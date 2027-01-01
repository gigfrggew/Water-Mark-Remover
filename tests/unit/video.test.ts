import { describe, expect, test } from 'vitest';
import type { Painter } from '../../src/engine/best-fill';
import { AiUnavailable, type Pixels } from '../../src/engine/repair';
import { renderMask } from '../../src/masks/edits';
import { splitMask } from '../../src/masks/regions';
import { looksLikeVideo } from '../../src/video/kind';
import { Patch } from '../../src/video/patch';
import { compare, surroundingsOf } from '../../src/video/reuse';
import { greyOf, isCut } from '../../src/video/scene-cut';
import { paint, type Paint } from '../fixtures/synthetic';

const W = 200, H = 140;
const mask = renderMask(W, H, [{ kind: 'box', from: { x: 80, y: 50 }, to: { x: 130, y: 80 } }]), [mark] = splitMask(mask);
const scene = (shift = 0, light = 0): Paint => (x, y) => [100 + light + 40 * Math.sin((x + shift) / 7), 120 + light + 40 * Math.cos(y / 9), 90 + light, 255];
const marked = (at: Paint): Paint => (x, y) => (x >= 80 && x < 130 && y >= 50 && y < 80 ? [255, 255, 255, 255] : at(x, y));
const noisy = (at: Paint, seed: number): Paint => (x, y) => at(x, y).map((v, c) => (c < 3 ? v + ((x * 31 + y * 17 + seed * 13 + c * 7) % 9) - 4 : v)) as ReturnType<Paint>;
const inside = ({ data, width }: Pixels) => [...data.subarray((65 * width + 105) * 4, (65 * width + 105) * 4 + 3)];

describe('noticing change around a mark', () => {
  const look = (at: Paint) => surroundingsOf(paint(W, H, at), mask, mark);
  test('camera noise is not change', () => expect(compare(look(noisy(scene(), 1)), look(noisy(scene(), 5))).still).toBe(true));
  test('a moving background is', () => expect(compare(look(scene()), look(scene(6))).still).toBe(false));
  test('a small light change is measured, not repaired again', () => {
    const { still, shift } = compare(look(scene()), look(scene(0, 3)));
    expect(still).toBe(true);
    expect(shift[0]).toBeCloseTo(3, 0);
  });
  test('slow drift does add up to a change', () => expect(compare(look(scene()), look(scene(0, 8))).still).toBe(false));
  test('what the watermark itself does is ignored', () => expect(compare(look(scene()), look(marked(scene()))).share).toBe(0));
  test('a mark covering everything is never called still', () => {
    const all = { width: W, height: H, data: new Uint8Array(W * H).fill(255) };
    const seen = surroundingsOf(paint(W, H, scene()), all, { x: 0, y: 0, width: W, height: H });
    expect(compare(seen, seen).still).toBe(false);
  });
});

describe('scene cuts', () => {
  const grey = (at: Paint) => greyOf(paint(32, 18, at).data);
  test('a different scene is a cut, a pan is not', () => {
    expect(isCut(grey(scene()), grey((x) => [x * 7, 20, 20, 255]))).toBe(true);
    expect(isCut(grey(scene()), grey(scene(1)))).toBe(false);
  });
});

describe('a mark through a video', () => {
  const quiet = { mode: 'fast' as const, onFallback: () => {} };
  const run = async (frames: Paint[], cuts: number[] = [], options = quiet) => {
    const patch = new Patch({ width: W, height: H }, mask, mark, { ...options }), out: Pixels[] = [];
    for (const [i, at] of frames.entries()) {
      const full = paint(W, H, marked(at)), { area } = patch;
      const part = paint(area.width, area.height, (x, y) => [...full.data.subarray(((y + area.y) * W + x + area.x) * 4, ((y + area.y) * W + x + area.x) * 4 + 4)] as ReturnType<Paint>);
      await patch.apply(part, cuts.includes(i));
      const whole = paint(W, H, (x, y) => (x >= area.x && y >= area.y && x < area.x + area.width && y < area.y + area.height
        ? [...part.data.subarray(((y - area.y) * area.width + x - area.x) * 4, ((y - area.y) * area.width + x - area.x) * 4 + 4)] as ReturnType<Paint> : marked(at)(x, y)));
      out.push(whole);
    }
    return { out, repairs: patch.repairs };
  };
  test('a still background is repaired once', async () => {
    const { out, repairs } = await run(Array.from({ length: 12 }, (_, i) => noisy(scene(), i)));
    expect(repairs).toBe(1);
    for (const frame of out) expect(Math.max(...inside(frame))).toBeLessThan(200);
  });
  test('a moving background is repaired again', async () => {
    expect((await run(Array.from({ length: 5 }, (_, i) => scene(i * 6)))).repairs).toBe(5);
  });
  test('a slow fade cannot drift away from the truth', async () => {
    const { out, repairs } = await run(Array.from({ length: 41 }, (_, i) => scene(0, i)));
    expect(repairs).toBeGreaterThan(3);
    expect(repairs).toBeLessThan(20);
    const truth = await run([scene(0, 40)]);
    expect(Math.abs(inside(out[40])[2] - inside(truth.out[0])[2])).toBeLessThan(4);
  });
  test('after a scene cut nothing of the old scene is left', async () => {
    const other: Paint = () => [20, 30, 160, 255], { out, repairs } = await run([scene(), scene(), other], [2]);
    expect(repairs).toBe(2);
    inside(out[2]).forEach((v, c) => expect(Math.abs(v - [20, 30, 160][c])).toBeLessThan(4));
  });
  test('unmarked pixels are never touched', async () => {
    const { out } = await run([scene(), scene(3)]);
    const source = paint(W, H, marked(scene(3)));
    mask.data.forEach((v, i) => { if (!v) for (let c = 0; c < 3; c++) if (out[1].data[i * 4 + c] !== source.data[i * 4 + c]) throw new Error(`pixel ${i} changed`); });
  });
  test('when the AI fails, Fast mode finishes and it is reported once', async () => {
    let told = 0;
    const painter: Painter = async () => { throw new AiUnavailable('device'); };
    const options = { mode: 'best', painter, onFallback: () => { told++; } } as unknown as typeof quiet;
    const stripes = (shift: number): Paint => (x) => ((x + shift) % 24 < 12 ? [150, 60, 40, 255] : [40, 80, 150, 255]);
    const { out } = await run([stripes(0), stripes(6), stripes(12)], [], options);
    expect(told).toBe(1);
    expect(Math.max(...inside(out[2]))).toBeLessThan(200);
  });
});

test('videos are told from pictures by their contents', () => {
  const ftyp = (brand: string) => new TextEncoder().encode(`\0\0\0\x18ftyp${brand}\0\0\0\0`);
  for (const brand of ['isom', 'mp42', 'qt  ', 'avc1', 'M4V ', 'iso5']) expect(looksLikeVideo(ftyp(brand)), brand).toBe(true);
  for (const brand of ['heic', 'heix', 'mif1', 'avif']) expect(looksLikeVideo(ftyp(brand)), brand).toBe(false);
  expect(looksLikeVideo(Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3))).toBe(true);
  expect(looksLikeVideo(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0))).toBe(false);
  expect(looksLikeVideo(new Uint8Array())).toBe(false);
});
