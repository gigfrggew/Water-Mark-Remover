import { describe, expect, test } from 'vitest';
import { renderMask, thin, type Edit } from '../../src/masks/edits';
import { splitMask } from '../../src/masks/regions';

const box = (x0: number, y0: number, x1: number, y1: number): Edit => ({ kind: 'box', from: { x: x0, y: y0 }, to: { x: x1, y: y1 } });

describe('far-apart marks are repaired one at a time, to save memory', () => {
  test('logos in opposite corners become two small areas', () => {
    const parts = splitMask(renderMask(4000, 3000, [box(20, 20, 320, 120), box(3600, 2800, 3900, 2900)]));
    expect(parts).toEqual([{ x: 20, y: 20, width: 300, height: 100 }, { x: 3600, y: 2800, width: 300, height: 100 }]);
  });
  test('marks that touch or nearly touch stay together', () => {
    expect(splitMask(renderMask(500, 500, [box(100, 100, 150, 150), box(155, 100, 200, 150)]))).toHaveLength(1);
  });
  test('one long mark is cut into manageable pieces that cover all of it exactly once', () => {
    const mask = renderMask(6000, 400, [box(0, 100, 6000, 200)]), parts = splitMask(mask);
    expect(parts.length).toBeGreaterThan(3);
    expect(Math.max(...parts.map((p) => p.width))).toBeLessThanOrEqual(1024);
    expect(parts.reduce((sum, p) => sum + p.width * p.height, 0)).toBe(6000 * 100);
  });
  test('nothing marked gives nothing to repair', () => expect(splitMask(renderMask(50, 50, []))).toEqual([]));
});

describe('brush strokes from fast mice and pens', () => {
  const dense = Array.from({ length: 4000 }, (_, i) => ({ x: 100 + i / 2, y: 500 + Math.sin(i / 200) * 200 }));
  test('are thinned without losing their ends or visibly changing shape', () => {
    const few = thin(dense, 80);
    expect(few.length).toBeLessThan(dense.length / 10);
    expect([few[0], few.at(-1)]).toEqual([dense[0], dense.at(-1)]);
    const area = (points: typeof dense) => renderMask(2300, 1000, [{ kind: 'stroke', points, radius: 80, erase: false }]).data.reduce((n, v) => n + (v ? 1 : 0), 0);
    expect(Math.abs(area(few) / area(dense) - 1)).toBeLessThan(0.005);
  });
  test('mark a 48 megapixel photo in well under a second', () => {
    const start = performance.now();
    renderMask(8000, 6000, [{ kind: 'stroke', points: Array.from({ length: 300 }, (_, i) => ({ x: 500 + i * 23, y: 3000 + (i % 40) * 20 })), radius: 700, erase: false }]);
    expect(performance.now() - start).toBeLessThan(900);
  });
});
