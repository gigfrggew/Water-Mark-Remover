import { describe, expect, test } from 'vitest';
import { fit, pan, toImage, toStage, zoomAt } from '../../src/ui/view';

const image = { width: 4000, height: 3000 }, stage = { width: 800, height: 800 };

describe('view', () => {
  test('fits a large picture inside the stage and centres it', () => {
    expect(fit(image, stage, 20)).toEqual({ scale: 0.19, x: 20, y: 115 });
  });
  test('does not enlarge a small picture', () => {
    expect(fit({ width: 100, height: 50 }, stage, 20)).toEqual({ scale: 1, x: 350, y: 375 });
  });
  test('keeps the spot under the cursor still while zooming', () => {
    const v = fit(image, stage, 20), p = { x: 300, y: 260 }, spot = toImage(v, p);
    const back = toStage(zoomAt(v, 3, p, image, stage), spot);
    expect(back.x).toBeCloseTo(300, 6);
    expect(back.y).toBeCloseTo(260, 6);
  });
  test('zoom stops at 16x and at half the fitted size', () => {
    const v = fit(image, stage, 0), c = { x: 400, y: 400 };
    expect(zoomAt(v, 1e6, c, image, stage).scale).toBe(16);
    expect(zoomAt(v, 1e-6, c, image, stage).scale).toBeCloseTo(0.1, 6);
  });
  test('the picture can never be dragged out of reach', () => {
    const v = fit(image, stage, 20);
    for (const [dx, dy] of [[1e5, 1e5], [-1e5, -1e5]]) {
      const p = pan(v, dx, dy, image, stage);
      const a = toStage(p, { x: 0, y: 0 }), b = toStage(p, { x: 4000, y: 3000 });
      expect(a.x).toBeLessThanOrEqual(stage.width - 48);
      expect(a.y).toBeLessThanOrEqual(stage.height - 48);
      expect(b.x).toBeGreaterThanOrEqual(48);
      expect(b.y).toBeGreaterThanOrEqual(48);
    }
  });
});
