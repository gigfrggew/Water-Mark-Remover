import { describe, expect, test } from 'vitest';
import { NothingToRepairFrom, repair, type Pixels } from '../../src/engine/repair';
import { renderMask } from '../../src/masks/edits';
import { paint, psnrInside, type Paint } from '../fixtures/synthetic';

const boxMask = (w: number, h: number, x0: number, y0: number, x1: number, y1: number) =>
  renderMask(w, h, [{ kind: 'box', from: { x: x0, y: y0 }, to: { x: x1, y: y1 } }]);

/** The clean picture with a black mark stamped over the masked pixels. */
function stamped(clean: Pixels, mask: { data: Uint8Array }): Pixels {
  const data = new Uint8ClampedArray(clean.data);
  mask.data.forEach((v, i) => { if (v) data.set([0, 0, 0, 255], i * 4); });
  return { ...clean, data };
}
const flat: Paint = () => [40, 120, 200, 255];
const gradient: Paint = (x, y) => [20 + x, 30 + y, 200 - x / 2, 255];

describe('fast repair', () => {
  test('restores a flat colour exactly', async () => {
    const clean = paint(80, 60, flat), mask = boxMask(80, 60, 20, 20, 50, 40);
    expect((await repair(stamped(clean, mask), mask, { mode: 'fast' })).data).toEqual(clean.data);
  });
  test('restores a smooth gradient so the mark cannot be seen', async () => {
    const clean = paint(160, 120, gradient), mask = boxMask(160, 120, 40, 40, 110, 80);
    const out = await repair(stamped(clean, mask), mask, { mode: 'fast' });
    expect(psnrInside(out, clean, mask.data)).toBeGreaterThan(40);
  });
  test('leaves every pixel outside the mark untouched, and does not modify its input', async () => {
    const noisy = paint(90, 90, (x, y) => [(x * 37 + y * 91) % 256, (x * y) % 256, (x * 13) % 256, 255]);
    const before = new Uint8ClampedArray(noisy.data), mask = boxMask(90, 90, 30, 30, 60, 60);
    const out = await repair(noisy, mask, { mode: 'fast' });
    expect(noisy.data).toEqual(before);
    let changed = 0;
    for (let i = 0; i < mask.data.length; i++)
      if (!mask.data[i]) for (let c = 0; c < 4; c++) if (out.data[i * 4 + c] !== before[i * 4 + c]) changed++;
    expect(changed).toBe(0);
  });
  test('keeps transparency, and hidden colours do not leak in', async () => {
    // Left half opaque white; right half fully transparent with black hidden underneath.
    const clean = paint(80, 40, (x) => (x < 40 ? [255, 255, 255, 255] : [0, 0, 0, 0]));
    const mask = boxMask(80, 40, 30, 10, 70, 30);
    const out = await repair(stamped(clean, mask), mask, { mode: 'fast' });
    const px = (x: number, y: number) => [...out.data.subarray((y * 80 + x) * 4, (y * 80 + x) * 4 + 4)];
    expect(px(65, 20)[3]).toBeLessThan(40);
    expect(px(32, 20)[3]).toBeGreaterThan(215);
    for (let x = 30; x < 70; x++) if (px(x, 20)[3] > 20) expect(px(x, 20)[0]).toBeGreaterThan(245); // what shows stays white, not grey
  });
  test('fills a mark in the corner of the picture', async () => {
    const clean = paint(60, 60, flat), mask = boxMask(60, 60, -5, -5, 20, 20);
    expect((await repair(stamped(clean, mask), mask, { mode: 'fast' })).data).toEqual(clean.data);
  });
  test('says so when the mark covers the whole picture', async () => {
    const image = paint(20, 20, flat);
    await expect(repair(image, boxMask(20, 20, 0, 0, 20, 20), { mode: 'fast' })).rejects.toThrow(NothingToRepairFrom);
  });
  test('returns equal pixels when nothing is marked', async () => {
    const image = paint(20, 20, gradient);
    expect((await repair(image, renderMask(20, 20, []), { mode: 'fast' })).data).toEqual(image.data);
  });
  test('stops when cancelled', async () => {
    const image = paint(20, 20, flat);
    await expect(repair(image, boxMask(20, 20, 2, 2, 8, 8), { mode: 'fast', signal: AbortSignal.abort() }))
      .rejects.toMatchObject({ name: 'AbortError' });
  });
  test('repairs a 1000 x 1000 mark in under 2 seconds', async () => {
    const image = paint(1100, 1100, gradient), mask = boxMask(1100, 1100, 50, 50, 1050, 1050);
    const start = performance.now();
    await repair(image, mask, { mode: 'fast' });
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe('detail', () => {
  /** How lively the marked area is: the average step between neighbouring pixels. A blur scores near 0. */
  const liveliness = (p: Pixels, mask: Uint8Array) => {
    let sum = 0, n = 0;
    for (let i = 1; i < mask.length; i++) if (mask[i] && mask[i - 1]) { sum += Math.abs(p.data[i * 4] - p.data[i * 4 - 4]); n++; }
    return sum / n;
  };
  const bricks: Paint = (x, y) => {
    const row = Math.floor(y / 10), mortar = y % 10 < 2 || (x + (row % 2) * 10) % 20 < 2;
    return mortar ? [210, 205, 200, 255] : [150, 70, 50, 255];
  };
  test('a brick wall is rebuilt as bricks, not a blur', async () => {
    const clean = paint(200, 160, bricks), mask = boxMask(200, 160, 80, 60, 122, 95);
    const out = await repair(stamped(clean, mask), mask, { mode: 'fast' });
    expect(psnrInside(out, clean, mask.data)).toBeGreaterThan(25);
  });
  test('rough texture stays as rough as its surroundings', async () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const clean = paint(180, 140, () => { const v = 60 + random() * 120; return [v, v * 0.8, v * 0.5, 255]; });
    const mask = boxMask(180, 140, 70, 50, 110, 90);
    const out = await repair(stamped(clean, mask), mask, { mode: 'fast' });
    expect(liveliness(out, mask.data)).toBeGreaterThan(liveliness(clean, mask.data) * 0.5);
  });
  test('an edge crossing the mark is joined up', async () => {
    const clean = paint(160, 120, (x, y) => (y < 60 ? [90, 160, 230, 255] : [40, (x * 7 + y * 13) % 60 + 60, 30, 255]));
    const mask = boxMask(160, 120, 60, 40, 95, 80);
    const out = await repair(stamped(clean, mask), mask, { mode: 'fast' });
    const blue = (x: number, y: number) => out.data[(y * 160 + x) * 4 + 2];
    expect(blue(77, 54)).toBeGreaterThan(200);
    expect(blue(77, 66)).toBeLessThan(60);
  });
  test('the page gets a turn at least every fifth of a second', async () => {
    const image = paint(900, 700, (x, y) => [(x * 37 + y * 91) % 256, (x * y) % 256, (x * 13) % 256, 255]);
    const mask = boxMask(900, 700, 200, 200, 600, 450);
    let last = performance.now(), longest = 0;
    const beat = setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; }, 5);
    await repair(image, mask, { mode: 'fast' });
    clearInterval(beat);
    expect(longest).toBeLessThan(200);
  }, 20_000);
});

test('a busy area is not filled from a calm one that merely has a similar average colour', async () => {
  // Grass: strong dark and light speckle. Water: flat, and exactly the grass's average colour.
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const clean = paint(260, 220, (_, y) => { const v = y < 120 ? (random() < 0.5 ? 40 : 160) : 100; return [v, v, v, 255]; });
  const mask = boxMask(260, 220, 90, 35, 150, 85);
  const out = await repair(stamped(clean, mask), mask, { mode: 'fast' });
  let calm = 0, n = 0;
  mask.data.forEach((v, i) => { if (v) { n++; if (Math.abs(out.data[i * 4] - 100) < 25) calm++; } });
  expect(calm / n).toBeLessThan(0.3);
});
