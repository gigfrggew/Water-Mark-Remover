import { describe, expect, test } from 'vitest';
import { Pace } from '../../src/engine/pace';
import { covered, hiddenIn, search, settle, viewOf, type View } from '../../src/video/background';
import { agree, back, corners, dropStill, follow, greys, rescale, STAY, joined, type Move } from '../../src/video/motion';
import { paint, type Paint } from '../fixtures/synthetic';

const W = 220, H = 160;
/** A scene with detail everywhere that never repeats, so each place can be recognised. */
const noise = (x: number, y: number, seed: number) => { const v = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453; return v - Math.floor(v); };
const soft = (x: number, y: number, size: number, seed: number) => {
  const u = x / size, v = y / size, a = Math.floor(u), b = Math.floor(v), s = (t: number) => t * t * (3 - 2 * t), f = s(u - a), g = s(v - b);
  return (noise(a, b, seed) * (1 - f) + noise(a + 1, b, seed) * f) * (1 - g) + (noise(a, b + 1, seed) * (1 - f) + noise(a + 1, b + 1, seed) * f) * g;
};
const world = (seed = 0): Paint => (x, y) => [0, 1, 2].map((c) => 40 + 110 * soft(x, y, 23, seed + c) + 80 * soft(x, y, 7, seed + 9 + c)).concat(255) as unknown as ReturnType<Paint>;
const seenBy = (at: Paint, [a, b, c, d, e, f]: Move): Paint => (x, y) => at(a * x + b * y + c, d * x + e * y + f);

const expectMove = (got: Move | null, want: Move, slack = 0.15) => {
  for (const [x, y] of [[20, 20], [200, 20], [20, 140], [200, 140]]) {
    const at = (m: Move) => [m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5]];
    at(got!).forEach((v, i) => expect(Math.abs(v - at(want)[i])).toBeLessThan(slack));
  }
};

describe('following the picture', () => {
  const none = new Uint8Array(W * H), see = (move: Move, seed = 0) => greys(paint(W, H, seenBy(world(seed), move)).data, W, H);
  const measure = (from: ReturnType<typeof see>, to: ReturnType<typeof see>, guess = STAY) => { const p = corners(from[0], none); return agree(p, follow(from, to, p, guess)); };
  test.each<[string, Move]>([
    ['nothing', STAY], ['a pan', [1, 0, 7.3, 0, 1, -4.6]], ['a fast pan', [1, 0, 21, 0, 1, 9]], ['a zoom', [1.04, 0, -4, 0, 1.04, -3]], ['a turn', [0.9986, 0.0523, -3, -0.0523, 0.9986, 6]],
  ])('measures %s to a fraction of a pixel', (_, move) => expectMove(measure(see(move), see(STAY)), move));
  test('different pictures have no move between them', () => expect(measure(see(STAY), see(STAY, 50))).toBeNull());
  test('a plain wall gives nothing to follow', () => expect(corners(greys(paint(W, H, () => [90, 90, 90, 255]).data, W, H)[0], none)).toHaveLength(0));
  test('moves can be joined and turned around', () => {
    const one: Move = [1.1, 0.1, 5, -0.1, 0.9, 3], two: Move = [0.9, 0, 2, 0.05, 1, -7];
    expectMove(joined(joined(one, two), back(joined(one, two))), STAY, 1e-6);
    expectMove(rescale([1, 0, 3, 0, 1, -2], 2, 40, 10), [1, 0, 6, 0, 1, -4], 1e-6);
  });
  test('corners that stand still while the camera moves are dropped', () => {
    const points = Float32Array.of(10, 10, 50, 50), to = Float32Array.of(10, 10.1, 58, 50);
    expect([...dropStill(points, to, [1, 0, 8, 0, 1, 0])].map((v) => Number.isNaN(v))).toEqual([true, true, false, false]);
    for (const still of [STAY, [1, 0, 1e-9, 0, 1, 0] as Move]) expect([...dropStill(points, Float32Array.of(10, 10, 50, 50), still)]).toEqual([10, 10, 50, 50]);
  });
});

describe('bringing back what a mark hides', () => {
  const X = 80, Y = 60, WIDE = 50, HIGH = 26, hidden = (x: number, y: number) => x >= X && x < X + WIDE && y >= Y && y < Y + HIGH;
  const flags = Uint8Array.from({ length: W * H }, (_, i) => (hidden(i % W, Math.floor(i / W)) ? 255 : 0)), mark = covered(flags, W), none = covered(new Uint8Array(W * H), W);
  interface Ask { frames: number; move: (i: number) => Move; over?: (i: number, at: Paint) => Paint; marked?: (i: number) => boolean; cuts?: number[] }
  const film = ({ frames, move, over = (_, at) => at, marked = () => true, cuts = [] }: Ask) => {
    const truth = Array.from({ length: frames }, (_, i) => paint(W, H, over(i, seenBy(world(cuts.filter((c) => c <= i).length * 40), move(i))))), views: View[] = [];
    truth.forEach((full, i) => {
      const shown = { ...full, data: full.data.slice() };
      if (marked(i)) flags.forEach((v, p) => { if (v) shown.data.set([255, 255, 255], p * 4); });
      const now = move(i), old = i ? move(i - 1) : STAY;
      views.push(viewOf(shown, marked(i) ? mark : none, i && !cuts.includes(i) ? views[i - 1] : null, joined(old, back(now))));
    });
    views.forEach((view, i) => settle(view, views[Math.min(frames - 1, i + 5)]));
    return { truth, views, at: async (i: number) => { const hidden = hiddenIn(views[i]); return { hidden, ...await search(views[i], hidden, (d) => views[i + d] ?? null, new Pace()) }; } };
  };
  const wrong = (truth: { data: Uint8ClampedArray }, { hidden: list, colour, count }: Awaited<ReturnType<ReturnType<typeof film>['at']>>) => {
    let sum = 0, n = 0;
    list.forEach((p, k) => { if (count[k]) for (let c = 0; c < 3; c++) { sum += Math.abs(truth.data[p * 4 + c] - colour[k * 3 + c]); n++; } });
    return n ? sum / n : 0;
  };
  const pan = (speed: number) => (i: number): Move => [1, 0, i * speed, 0, 1, 0];

  test('a pan shows all of it, and it is the real picture', async () => {
    const { truth, at } = film({ frames: 31, move: pan(4.3) }), found = await at(15);
    expect(found.hidden).toHaveLength(WIDE * HIGH);
    expect(found.left).toBe(0);
    expect(wrong(truth[15], found)).toBeLessThan(4);
  });
  test('zooming and turning work as well', async () => {
    const move = (i: number): Move => { const s = 1 + (i - 15) * 0.004, r = (i - 15) * 0.006; return [s * Math.cos(r), -s * Math.sin(r), i * 3.1, s * Math.sin(r), s * Math.cos(r), i * 1.7]; };
    const { truth, at } = film({ frames: 31, move }), found = await at(15);
    expect(found.left).toBeLessThan(found.hidden.length * 0.05);
    expect(wrong(truth[15], found)).toBeLessThan(6);
  });
  test('a still camera shows nothing, and nothing is made up', async () => {
    const { at } = film({ frames: 12, move: () => STAY }), found = await at(6);
    expect(found.left).toBe(found.hidden.length);
  });
  test('with a still camera, frames without the mark give the background', async () => {
    const { truth, at } = film({ frames: 12, move: () => STAY, marked: (i) => i >= 5 }), found = await at(8);
    expect(found.left).toBe(0);
    expect(wrong(truth[8], found)).toBeLessThan(1);
  });
  test('a mark that is there before its start time is not brought back', async () => {
    const { views, truth, at } = film({ frames: 12, move: () => STAY, marked: () => true });
    for (let i = 0; i < 5; i++) Object.assign(views[i], { mask: none.mask, blocked: none.blocked });
    const found = await at(8);
    expect(found.hidden.length - found.left).toBe(0);
    expect(truth).toHaveLength(12);
  });
  test('nothing is taken from another scene', async () => {
    // The new scene has one more frame, which shows a strip of 6 pixels. The old scene shows everything, but it is a different picture.
    const { truth, at } = film({ frames: 12, move: pan(6), cuts: [10], marked: (i) => i >= 10 }), found = await at(10);
    expect(found.hidden.length - found.left).toBeLessThanOrEqual(6 * HIGH);
    expect(wrong(truth[10], found)).toBeLessThan(6);
  });
  test('a light change between the frames is evened out', async () => {
    const { truth, at } = film({ frames: 31, move: pan(4), over: (i, scene) => (x, y) => scene(x, y).map((v, c) => (c < 3 ? v + i * 0.6 : v)) as unknown as ReturnType<Paint> }), found = await at(15);
    expect(wrong(truth[15], found)).toBeLessThan(5);
  });
  test('a title that stands still is never copied into the picture', async () => {
    const letters = (x: number, y: number) => y >= 94 && y < 118 && x >= 20 && x < 200 && x % 12 < 5;
    const { truth, views, at } = film({ frames: 31, move: (i) => [1, 0, i * 0.7, 0, 1, i * 3], over: (_, scene) => (x, y) => (letters(x, y) ? [250, 250, 250, 255] : scene(x, y)) }), found = await at(15);
    const title = views[15].title!;
    expect(title[100 * W + 26]).toBe(1);
    expect(title[30 * W + 100]).toBe(0);
    expect(found.left).toBeLessThan(found.hidden.length * 0.5);
    expect(wrong(truth[15], found)).toBeLessThan(6);
  });
  test('what moved by itself in the other frames is refused or outvoted', async () => {
    const visitor = (i: number) => (x: number, y: number) => (x - (i * 11 - 60)) ** 2 + (y - 70) ** 2 < 20 ** 2;
    const { truth, at } = film({ frames: 31, move: pan(4), over: (i, scene) => (x, y) => (i !== 15 && visitor(i)(x, y) ? [255, 0, 0, 255] : scene(x, y)) }), found = await at(15);
    expect(wrong(truth[15], found)).toBeLessThan(8);
  });
});
