import { describe, expect, test } from 'vitest';
import { Pace } from '../../src/engine/pace';
import type { Pixels } from '../../src/engine/repair';
import { takeOff, type Ink } from '../../src/engine/see-through';
import { renderMask } from '../../src/masks/edits';
import { paint } from '../fixtures/synthetic';

const W = 360, H = 260, PART = { x: 30, y: 25, width: 300, height: 210 };
/** Soft hills of colour with a horizon, a little like a landscape. */
const scene = () => paint(W, H, (x, y) => {
  const light = 120 + 45 * Math.sin(x / 31 + y / 47) + 25 * Math.sin(y / 13 - x / 57) + (y > 150 ? -35 : 0);
  return [light + 20, light * 0.9, light * 0.8 + 15, 255];
});
const ring = (x: number, y: number) => { const r = Math.hypot(x - 180, y - 130); return r > 62 && r < 82; };
const bars = (x: number, y: number) => x > 60 && x < 300 && y > 115 && y < 147 && (x + 20) % 60 < 42;
type Shape = (x: number, y: number) => number;
const RING: Shape = (x, y) => +ring(x, y), LOGO: Shape = (x, y) => +(ring(x, y) || bars(x, y)), STACKED: Shape = (x, y) => +ring(x, y) + +bars(x, y);

function stamp(picture: Pixels, shape: Shape, { keep, add }: Ink): Pixels {
  const data = picture.data.slice();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let n = shape(x, y); n > 0; n--)
    for (let c = 0; c < 3; c++) { const i = (y * W + x) * 4 + c; data[i] = Math.round(data[i] * keep + add[c]); }
  return { ...picture, data };
}
const mark = () => renderMask(W, H, [{ kind: 'box', from: { x: PART.x, y: PART.y }, to: { x: PART.x + PART.width, y: PART.y + PART.height } }]);
const run = async (image: Pixels, signal?: AbortSignal) => ({ image, left: await takeOff(image, mark(), PART, new Pace(signal)) });
/** The largest and the average difference from the real picture, where nothing is left to paint. */
function compare(image: Pixels, truth: Pixels, left: Uint8Array) {
  let most = 0, sum = 0, n = 0;
  for (let i = 0; i < left.length; i++) if (!left[i]) for (let c = 0; c < 3; c++) { const d = Math.abs(image.data[i * 4 + c] - truth.data[i * 4 + c]); most = Math.max(most, d); sum += d; n++; }
  return { most, average: sum / n };
}
const share = (left: Uint8Array) => left.reduce((n, v) => n + +(v > 0), 0) / (PART.width * PART.height);

describe('see-through watermarks', () => {
  const inks: [string, Ink][] = [
    ['white', { keep: 0.6, add: [102, 102, 102] }], ['faint white', { keep: 0.75, add: [64, 64, 64] }],
    ['black', { keep: 0.65, add: [0, 0, 0] }], ['orange', { keep: 0.5, add: [127, 70, 10] }],
  ];
  test.each(inks)('the picture under a %s one comes back', async (_, ink) => {
    const truth = scene(), { image, left } = await run(stamp(truth, LOGO, ink));
    expect(left).not.toBeNull();
    const { most, average } = compare(image, truth, left!.data);
    expect(average).toBeLessThan(1);
    expect(most).toBeLessThan(12);
    expect(share(left!.data)).toBeLessThan(0.25);
  });
  test('the picture comes back where two parts overlap', async () => {
    const truth = scene(), { image, left } = await run(stamp(truth, STACKED, { keep: 0.7, add: [70, 70, 70] }));
    expect(left).not.toBeNull();
    expect(compare(image, truth, left!.data).most).toBeLessThan(15);
  });
  test('a logo weaker than its letters leaves nothing behind on dark rocks', async () => {
    // On the bright sky both look equally strong, so the difference only shows on the rocks.
    let seed = 9;
    const grain = () => ((seed = (seed * 48271) % 2147483647) % 17) - 8;
    const truth = paint(W, H, (x, y) => {
      const v = x + y > 370 ? 45 + 12 * Math.sin(x / 9) * Math.sin(y / 7) + grain() : 190 + 20 * Math.sin(x / 31 + y / 47);
      return [v, v * 0.92, v, 255];
    });
    const letters: Shape = (x, y) => +(x > 45 && x < 315 && y > 35 && y < 225 && x % 30 < 16 && y % 40 < 28 && Math.hypot(x - 180, y - 130) > 88);
    const marked = stamp(stamp(truth, letters, { keep: 0.55, add: [115, 115, 115] }), RING, { keep: 0.72, add: [82, 82, 82] });
    const { image, left } = await run(marked);
    expect(left).not.toBeNull();
    let visible = 0, all = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (!ring(x, y)) continue;
      const i = y * W + x;
      all++;
      if (!left!.data[i] && Math.abs(image.data[i * 4] - truth.data[i * 4]) > 25) visible++;
    }
    expect(visible / all).toBeLessThan(0.01);
  });
  /** Leaves: lots of hard edges in all directions, with a plain wall next to them. */
  const leaves = () => {
    let seed = 5;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const spots = Array.from({ length: 500 }, () => ({ x: random(W), y: random(H), r: 3 + random(7), v: 25 + random(150), g: random(40) }));
    return paint(W, H, (x, y) => {
      let v = 125 + 15 * Math.sin(y / 31), g = 0;
      if (x < 210) for (const spot of spots) if (Math.hypot(x - spot.x, (y - spot.y) * 1.6) < spot.r) { v = spot.v; g = spot.g; }
      return [v, v + g, v * 0.8, 255];
    });
  };
  /** Share of the watermark that is still in sight. */
  const visible = (image: Pixels, truth: Pixels, left: Uint8Array, shape: Shape) => {
    let seen = 0, all = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (!shape(x, y)) continue;
      const i = y * W + x;
      all++;
      if (!left[i] && Math.abs(image.data[i * 4] - truth.data[i * 4]) > 25) seen++;
    }
    return seen / all;
  };
  test('a white one is found among leaves, where most edges are not its own', async () => {
    const truth = leaves(), { image, left } = await run(stamp(truth, LOGO, inks[0][1]));
    expect(left).not.toBeNull();
    expect(visible(image, truth, left!.data, LOGO)).toBeLessThan(0.1);
    expect(share(left!.data)).toBeLessThan(0.45);
  });
  test('leaves without a watermark are left alone', async () => {
    expect((await run(leaves())).left).toBeNull();
  });
  test('a letter that hardly shows on a bright sky is found too', async () => {
    const truth = paint(W, H, (x, y) => { const v = x < 200 ? 110 + 25 * Math.sin(x / 31 + y / 47) : 228 + 3 * Math.sin(y / 40); return [v, v, v, 255]; });
    const letters: Shape = (x, y) => +(y > 70 && y < 190 && ((x > 50 && x < 180 && x % 40 < 22) || (x > 240 && x < 275)));
    const faint: Shape = (x, y) => +(x > 200 && letters(x, y) > 0);
    const { image, left } = await run(stamp(truth, letters, inks[0][1]));
    expect(left).not.toBeNull();
    let off = 0, all = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (faint(x, y)) { const i = y * W + x; all++; if (!left!.data[i] && Math.abs(image.data[i * 4] - truth.data[i * 4]) > 5) off++; }
    expect(off / all).toBeLessThan(0.05);
  });
  test('nothing outside the mark changes', async () => {
    const before = stamp(scene(), RING, inks[0][1]), { image, left } = await run({ ...before, data: before.data.slice() });
    expect(left).not.toBeNull();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (x >= PART.x && x < PART.x + PART.width && y >= PART.y && y < PART.y + PART.height) continue;
      const i = y * W + x;
      if (left!.data[i] || [0, 1, 2, 3].some((c) => image.data[i * 4 + c] !== before.data[i * 4 + c])) throw new Error(`changed at ${x},${y}`);
    }
  });
  test('colours that were pushed past white are painted, not guessed', async () => {
    const light = paint(W, H, (x, y) => [225 + 30 * Math.sin(x / 23 - y / 19), 150 + 40 * Math.sin(x / 31 + y / 17), 170, 255]);
    const { left } = await run(stamp(light, RING, { keep: 0.75, add: [75, 75, 75] }));
    expect(left).not.toBeNull();
    for (let y = 30; y < 230; y++) for (let x = 90; x < 270; x++) { const r = Math.hypot(x - 180, y - 130); if (r > 65 && r < 79 && light.data[(y * W + x) * 4] > 244) expect(left!.data[y * W + x]).toBeGreaterThan(0); }
  });

  const others: [string, () => Pixels][] = [
    ['a plain picture', scene],
    ['a solid logo', () => stamp(scene(), LOGO, { keep: 0, add: [220, 30, 30] })],
    ['a solid object with its own shading', () => { const s = scene(); for (let y = 90; y < 180; y++) for (let x = 120; x < 240; x++) s.data.set([60 + y / 3, 40 + x / 9, 30], (y * W + x) * 4); return s; }],
    ['noise', () => { let seed = 5; return paint(W, H, () => { const v = (seed = (seed * 48271) % 2147483647) % 200; return [v, v, v, 255]; }); }],
    ['a picture with see-through pixels of its own', () => { const s = stamp(scene(), LOGO, inks[0][1]); s.data[(130 * W + 180) * 4 + 3] = 100; return s; }],
  ];
  test.each(others)('%s is left to the usual repair, untouched', async (_, make) => {
    const before = make(), { image, left } = await run({ ...before, data: before.data.slice() });
    expect(left).toBeNull();
    expect(Buffer.compare(Buffer.from(image.data), Buffer.from(before.data))).toBe(0);
  });
  test('it can be cancelled, and then nothing has changed', async () => {
    const before = stamp(scene(), LOGO, inks[0][1]), image = { ...before, data: before.data.slice() }, stop = new AbortController();
    const going = run(image, stop.signal);
    setTimeout(() => stop.abort(), 20);
    await expect(going).rejects.toThrow();
    expect(Buffer.compare(Buffer.from(image.data), Buffer.from(before.data))).toBe(0);
  });
});
