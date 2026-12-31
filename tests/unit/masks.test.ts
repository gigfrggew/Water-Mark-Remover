import { describe, expect, test } from 'vitest';
import { maskBounds, type Mask } from '../../src/masks/mask';
import { renderMask, type Edit } from '../../src/masks/edits';
import { add, emptyHistory, redo, undo } from '../../src/masks/history';

const marked = (m: Mask) => m.data.reduce((n, v) => n + (v ? 1 : 0), 0);
const at = (m: Mask, x: number, y: number) => m.data[y * m.width + x];
const box = (x0: number, y0: number, x1: number, y1: number): Edit =>
  ({ kind: 'box', from: { x: x0, y: y0 }, to: { x: x1, y: y1 } });
const line = (points: [number, number][], radius: number, erase = false): Edit =>
  ({ kind: 'stroke', points: points.map(([x, y]) => ({ x, y })), radius, erase });

describe('box marks', () => {
  test('cover the dragged area whichever corner the drag starts from', () => {
    for (const e of [box(2, 3, 6, 5), box(6, 5, 2, 3), box(6, 3, 2, 5)]) {
      const m = renderMask(10, 10, [e]);
      expect(marked(m)).toBe(8);
      expect(at(m, 2, 3)).toBe(255);
      expect(at(m, 5, 4)).toBe(255);
      expect(at(m, 6, 4)).toBe(0);
    }
  });
  test('include every pixel they partly touch', () => {
    expect(maskBounds(renderMask(10, 10, [box(2.6, 3.1, 4.2, 3.9)]))).toEqual({ x: 2, y: 3, width: 3, height: 1 });
  });
  test('are clipped at the picture edge without wrapping to the next row', () => {
    const m = renderMask(10, 10, [box(8, 8, 50, 50)]);
    expect(marked(m)).toBe(4);
    expect(at(m, 0, 9)).toBe(0);
  });
  test('entirely outside the picture mark nothing', () => {
    expect(marked(renderMask(10, 10, [box(-20, -20, -5, -5)]))).toBe(0);
  });
});

describe('brush marks', () => {
  test('a single tap leaves a round dot of the brush radius', () => {
    const m = renderMask(41, 41, [line([[20.5, 20.5]], 10)]);
    expect(at(m, 20, 11)).toBe(255);
    expect(at(m, 20, 9)).toBe(0);
    expect(at(m, 12, 12)).toBe(0); // the corner of the square around the dot
    expect(Math.abs(marked(m) - Math.PI * 100)).toBeLessThan(12);
  });
  test('a fast stroke has no gaps between far-apart points', () => {
    const m = renderMask(100, 20, [line([[5, 10], [95, 10]], 3)]);
    for (let x = 5; x < 95; x++) expect(at(m, x, 10)).toBe(255);
    expect(at(m, 50, 15)).toBe(0);
  });
  test('running off the picture is clipped', () => {
    const m = renderMask(10, 10, [line([[-5, 5], [15, 5]], 2)]);
    expect(at(m, 0, 5)).toBe(255);
    expect(at(m, 9, 5)).toBe(255);
    expect(at(m, 0, 9)).toBe(0);
  });
  test('the eraser clears only where it passes, and later marks cover it again', () => {
    const erased = [box(0, 0, 20, 20), line([[10, 10]], 3, true)];
    const m = renderMask(20, 20, erased);
    expect(at(m, 10, 10)).toBe(0);
    expect(at(m, 1, 1)).toBe(255);
    expect(at(renderMask(20, 20, [...erased, box(8, 8, 12, 12)]), 10, 10)).toBe(255);
  });
});

test('bounds of an empty mask are null', () => {
  expect(maskBounds(renderMask(5, 5, []))).toBeNull();
});

describe('undo history', () => {
  const a = box(0, 0, 1, 1), b = box(1, 1, 2, 2), c = box(2, 2, 3, 3);
  test('undo then redo restores the mark', () => {
    const h = add(add(emptyHistory, a), b);
    expect(undo(h).done).toEqual([a]);
    expect(redo(undo(h)).done).toEqual([a, b]);
  });
  test('a new mark after undo discards what was undone', () => {
    const h = add(undo(add(add(emptyHistory, a), b)), c);
    expect(redo(h).done).toEqual([a, c]);
  });
  test('undo and redo with nothing to do are safe', () => {
    expect(undo(emptyHistory).done).toEqual([]);
    expect(redo(emptyHistory).done).toEqual([]);
  });
});
