import { describe, expect, test } from 'vitest';
import { boundsOf, drawingOf, editsAt, fullestMasks, marksOf, near, retime } from '../../src/masks/timing';
import { renderMask, type Edit } from '../../src/masks/edits';
import { timedMask } from '../../src/masks/source';
import { splitMask } from '../../src/masks/regions';
import { Patch } from '../../src/video/patch';
import { during, exact } from '../../src/ui/words';
import { paint } from '../fixtures/synthetic';

const box = (x0: number, y0: number, x1: number, y1: number): Edit => ({ kind: 'box', from: { x: x0, y: y0 }, to: { x: x1, y: y1 } });
const dot = (x: number, y: number, more = {}): Edit => ({ kind: 'stroke', points: [{ x, y }], radius: 4, erase: false, ...more });
const time = (mark: number, from: number, to = Infinity): Edit => ({ kind: 'time', mark, from, to });
const FRAME = 1 / 30, at = (edits: Edit[], n: number) => editsAt(edits, n * FRAME, (n + 1) * FRAME);
const logo = box(0, 0, 10, 10), banner = box(20, 20, 40, 30);

describe('when marks are there', () => {
  test('a mark counts for the whole video until it is given a time', () => {
    expect(marksOf([logo])).toEqual([{ id: 0, from: 0, to: Infinity }]);
    expect(at([logo], 0)).toEqual([logo]);
    expect(at([logo], 9999)).toEqual([logo]);
  });
  test('it is on from exactly its first frame to its last one', () => {
    const edits = [logo, banner, time(1, 90 * FRAME, 120 * FRAME)];
    for (const [n, count] of [[0, 1], [89, 1], [90, 2], [120, 2], [121, 1]]) expect(at(edits, n), `frame ${n}`).toHaveLength(count);
  });
  test('the newest time counts, and undoing it brings back the one before', () => {
    const edits = [logo, time(0, 1), time(0, 2)];
    expect(marksOf(edits)[0].from).toBe(2);
    expect(marksOf(edits.slice(0, -1))[0].from).toBe(1);
  });
  test('strokes painted onto a mark share its time, and erasing always works', () => {
    const edits = [dot(5, 5), dot(12, 5, { joins: 0 }), logo, dot(5, 5, { erase: true }), time(0, 1)];
    expect(marksOf(edits).map((m) => m.id)).toEqual([0, 2]);
    expect(at(edits, 0)).toEqual([edits[2], edits[3]]);
    expect(at(edits, 30)).toHaveLength(4);
  });
  test('a video can hold marks that together cover everything, but not at one moment', () => {
    const halves = [box(0, 0, 10, 20), box(10, 0, 20, 20)];
    expect(fullestMasks(20, 20, halves).every((m) => m.data.includes(0))).toBe(false);
    expect(fullestMasks(20, 20, [...halves, time(0, 0, 1), time(1, 2)]).every((m) => m.data.includes(0))).toBe(true);
  });
});

describe('setting a start and an end', () => {
  const video = { first: { start: 0 }, duration: 5 }, frame = (n: number) => ({ start: n * FRAME, end: (n + 1) * FRAME }), whole = { id: 3, from: 0, to: Infinity };
  test('takes the frame on screen', () => {
    expect(retime(whole, 'from', frame(90), video)).toEqual(time(3, 90 * FRAME));
    expect(retime(whole, 'to', frame(90), video)).toEqual(time(3, 0, 90 * FRAME));
  });
  test('the first and last frame mean the whole video again', () => {
    expect(retime({ ...whole, from: 3 }, 'from', frame(0), video)).toEqual(time(3, 0));
    expect(retime({ ...whole, to: 3 }, 'to', frame(149), video)).toEqual(time(3, 0));
  });
  test('a start after the end, or the other way round, drops the old one', () => {
    expect(retime({ id: 3, from: 1, to: 2 }, 'from', frame(90), video)).toEqual(time(3, 90 * FRAME));
    expect(retime({ id: 3, from: 4, to: Infinity }, 'to', frame(90), video)).toEqual(time(3, 0, 90 * FRAME));
  });
  test('is shown in words', () => {
    expect(during(whole)).toBe('whole video');
    expect(during({ from: 90 * FRAME, to: Infinity })).toBe('0:03.0 to end');
    expect(during({ from: 0, to: 65.34 })).toBe('start to 1:05.3');
    expect([0, 0.1, 0.3, 59.96, 60].map(exact)).toEqual(['0:00.0', '0:00.1', '0:00.3', '0:59.9', '1:00.0']);
  });
});

test('the outline of a mark, and what is close to it', () => {
  const shape = boundsOf([dot(10, 10), dot(30, 10), dot(90, 90, { erase: true }), time(0, 1)])!;
  expect(shape).toEqual({ x: 6, y: 6, width: 28, height: 8 });
  expect(boundsOf([])).toBeNull();
  expect(near(shape, boundsOf([dot(45, 10)])!, 8)).toBe(true);
  expect(near(shape, boundsOf([dot(60, 10)])!, 8)).toBe(false);
  expect(drawingOf([logo, banner], marksOf([logo, banner]).slice(1))).toEqual([banner]);
});

test('the same mask comes back until something starts or ends', async () => {
  const masks = timedMask(50, 50, [logo, banner, time(1, 1, 2)]), ask = (start: number) => masks.maskAt({ start, end: start + FRAME }, () => { throw new Error('not needed'); });
  const early = await ask(0);
  expect(await ask(0.5)).toBe(early);
  const on = await ask(1);
  expect(on).not.toBe(early);
  expect(await ask(1.5)).toBe(await ask(1.9));
  expect(on.data[25 * 50 + 30]).toBe(255);
  expect((await ask(3)).data).toEqual(early.data);
});

describe('a mark that stays while another comes', () => {
  const W = 200, H = 140, first = box(20, 20, 60, 40), second = box(120, 30, 160, 50);
  const alone = renderMask(W, H, [first]), both = renderMask(W, H, [first, second]), [mark] = splitMask(alone);
  test('keeps its repair, and is told what else is marked', async () => {
    const patch = new Patch({ width: W, height: H }, alone, mark, { mode: 'fast', onFallback: () => {} }), { area } = patch;
    const frame = (banner: boolean) => paint(area.width, area.height, (px, py) => {
      const x = px + area.x, y = py + area.y;
      return banner && x >= 120 && x < 160 && y >= 30 && y < 50 ? [255, 255, 255, 255] : [90 + 40 * Math.sin(x / 7), 110 + 40 * Math.cos(y / 9), 90, 255];
    });
    await patch.apply(frame(false), false);
    expect(patch.goesOnIn(both, splitMask(both)[0])).toBe(true);
    await patch.apply(frame(true), false);
    expect(patch.goesOnIn(alone, mark)).toBe(true);
    await patch.apply(frame(false), false);
    expect(patch.repairs).toBe(1);
  });
  test('a different spot, or a different shape in it, starts afresh', () => {
    const patch = new Patch({ width: W, height: H }, alone, mark, { mode: 'fast', onFallback: () => {} });
    expect(patch.goesOnIn(both, splitMask(both)[1])).toBe(false);
    expect(patch.goesOnIn(renderMask(W, H, [first, dot(40, 30, { erase: true })]), mark)).toBe(false);
  });
});
