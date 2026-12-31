import { describe, expect, test, vi } from 'vitest';
import { planTiles, TILE, type Painter } from '../../src/engine/best-fill';
import { repair, type Pixels } from '../../src/engine/repair';
import { renderMask } from '../../src/masks/edits';
import { paint, type Paint } from '../fixtures/synthetic';

const N = TILE * TILE;
const boxMask = (w: number, h: number, x0: number, y0: number, x1: number, y1: number) =>
  renderMask(w, h, [{ kind: 'box', from: { x: x0, y: y0 }, to: { x: x1, y: y1 } }]);
const busy: Paint = (x, y) => [(x * 37 + y * 91) % 200, (x * y) % 200, (x * 13) % 200, 255];
/** Stands in for the AI: paints every hole green and records what it was shown. */
function greenPainter() {
  const shown: { image: Float32Array; hole: Float32Array }[] = [];
  const painter: Painter = async (image, hole) => {
    shown.push({ image, hole });
    const out = new Float32Array(3 * N);
    for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) out[c * N + i] = hole[i] ? (c === 1 ? 250 : 0) : image[c * N + i] * 255;
    return out;
  };
  return { painter, shown };
}
const px = (p: Pixels, x: number, y: number) => [...p.data.subarray((y * p.width + x) * 4, (y * p.width + x) * 4 + 4)];

describe('AI repair', () => {
  test('fills the mark with what the AI painted and leaves every other pixel alone', async () => {
    const image = paint(700, 600, busy), mask = boxMask(700, 600, 200, 200, 330, 290), { painter, shown } = greenPainter();
    const out = await repair(image, mask, { mode: 'best', painter });
    expect(shown).toHaveLength(1);
    expect(px(out, 260, 240)).toEqual([0, 250, 0, 255]);
    let changed = 0;
    mask.data.forEach((v, i) => { if (!v) for (let c = 0; c < 4; c++) if (out.data[i * 4 + c] !== image.data[i * 4 + c]) changed++; });
    expect(changed).toBe(0);
  });
  test('never shows the AI any of the watermark', async () => {
    const image = paint(900, 700, busy), mask = boxMask(900, 700, 150, 150, 560, 400), { painter, shown } = greenPainter();
    mask.data.forEach((v, i) => { if (v) image.data.set([255, 255, 255, 255], i * 4); });
    await repair(image, mask, { mode: 'best', painter });
    for (const { image: seen, hole } of shown)
      for (let i = 0; i < 3 * N; i++) if (seen[i] > 0.8) throw new Error(`watermark visible, hole=${hole[i % N]}`);
  });
  test('a mark in the corner of a picture smaller than the AI works on is filled', async () => {
    const image = paint(140, 90, busy), mask = boxMask(140, 90, 0, 0, 50, 40), { painter, shown } = greenPainter();
    const out = await repair(image, mask, { mode: 'best', painter });
    expect(px(out, 0, 0)).toEqual([0, 250, 0, 255]);
    expect(px(out, 49, 39)).toEqual([0, 250, 0, 255]);
    expect(shown[0].hole.some((v) => v === 0)).toBe(true);
  });
  test('a large mark is filled completely, piece by piece', async () => {
    const image = paint(1400, 1000, busy), mask = boxMask(1400, 1000, 200, 150, 1200, 850), { painter, shown } = greenPainter();
    const out = await repair(image, mask, { mode: 'best', painter });
    expect(shown.length).toBeGreaterThan(3);
    let missed = 0;
    mask.data.forEach((v, i) => { if (v && out.data[i * 4 + 1] < 245) missed++; });
    expect(missed).toBe(0);
  });
  test('later pieces can see what earlier ones painted', async () => {
    const image = paint(1400, 600, busy), mask = boxMask(1400, 600, 200, 200, 1200, 320), { painter, shown } = greenPainter();
    await repair(image, mask, { mode: 'best', painter });
    const second = shown[1];
    let green = 0;
    for (let i = 0; i < N; i++) if (!second.hole[i] && second.image[N + i] > 0.95) green++;
    expect(green).toBeGreaterThan(500);
  });
  test.each([['wide', 1200, 400], ['tall', 400, 1200]])('the join in a %s mark is as soft at its edges as in its middle', async (shape, right, bottom) => {
    const wide = shape === 'wide', image = paint(1400, 1400, busy), mask = boxMask(1400, 1400, 200, 200, right, bottom);
    let piece = 0;
    const flat: Painter = async (seen) => { const out = new Float32Array(3 * N).fill(++piece * 60); return seen.length ? out : seen; };
    const out = await repair(image, mask, { mode: 'best', painter: flat });
    expect(piece).toBeGreaterThan(1);
    // Every line across the join must look like the one through the middle of the mark. 1 of 255 is rounding.
    for (let along = 200; along < 1200; along++)
      for (const at of [200, 210, 399]) {
        const [here, middle] = wide ? [px(out, along, at), px(out, along, 300)] : [px(out, at, along), px(out, 300, along)];
        if (Math.abs(here[0] - middle[0]) > 1) throw new Error(`hard edge at ${along}, line ${at}: ${here[0]} beside ${middle[0]}`);
      }
  });
  test('a plain background needs no AI', async () => {
    const image = paint(300, 200, (x, y) => [60 + x / 4, 120 + y / 4, 210, 255]), painter = vi.fn<Painter>();
    await repair(image, boxMask(300, 200, 100, 60, 180, 120), { mode: 'best', painter });
    expect(painter).not.toHaveBeenCalled();
  });
  test('an edge crossing an otherwise plain mark does use the AI', async () => {
    const image = paint(300, 200, (_, y) => (y < 90 ? [90, 160, 230, 255] : [60, 90, 40, 255])), { painter, shown } = greenPainter();
    await repair(image, boxMask(300, 200, 100, 60, 180, 120), { mode: 'best', painter });
    expect(shown).toHaveLength(1);
  });
  test('marks beside transparent areas keep their transparency', async () => {
    const image = paint(300, 200, (x, y) => (x < 150 ? busy(x, y) : [0, 0, 0, 0])), painter = vi.fn<Painter>();
    const out = await repair(image, boxMask(300, 200, 120, 60, 220, 120), { mode: 'best', painter });
    expect(painter).not.toHaveBeenCalled();
    expect(px(out, 210, 90)[3]).toBeLessThan(40);
  });
  test('cancelling stops before the next piece', async () => {
    const image = paint(1400, 600, busy), mask = boxMask(1400, 600, 200, 200, 1200, 320), stop = new AbortController(), { painter, shown } = greenPainter();
    const once: Painter = async (...args) => { const out = await painter(...args); stop.abort(); return out; };
    await expect(repair(image, mask, { mode: 'best', painter: once, signal: stop.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(shown).toHaveLength(1);
  });
});

describe('planning the pieces', () => {
  test('a small mark is one piece at full detail', () => {
    expect(planTiles({ x: 1000, y: 900, width: 200, height: 80 }, { width: 4000, height: 3000 }))
      .toEqual([{ target: { x: 1000, y: 900, width: 200, height: 80 }, crop: { x: 844, y: 684, size: 512 } }]);
  });
  test.each([[1024, 1024], [1024, 40], [441, 440], [900, 300]])('pieces cover a %i x %i mark, each with picture around it', (width, height) => {
    const mark = { x: 700, y: 800, width, height }, tiles = planTiles(mark, { width: 4000, height: 3000 });
    const covered = new Uint8Array(width * height);
    for (const { target: t, crop } of tiles) {
      expect(crop.size).toBeLessThanOrEqual(768);
      expect(t.x - crop.x).toBeGreaterThanOrEqual(100);
      expect(crop.x + crop.size - t.x - t.width).toBeGreaterThanOrEqual(100);
      for (let y = t.y; y < t.y + t.height; y++) covered.fill(1, (y - mark.y) * width + t.x - mark.x, (y - mark.y) * width + t.x - mark.x + t.width);
    }
    expect(covered.includes(0)).toBe(false);
  });
});
