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
    expect(px(50, 20)[0]).toBeGreaterThan(250); // visible part stays white, not grey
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
