import { describe, expect, test } from 'vitest';
import { looksLikeVideo } from '../../src/video/kind';
import { greyOf, isCut } from '../../src/video/scene-cut';
import { paint, type Paint } from '../fixtures/synthetic';

describe('scene cuts', () => {
  const grey = (at: Paint) => greyOf(paint(32, 18, at).data), scene = (shift = 0): Paint => (x, y) => [100 + 40 * Math.sin((x + shift) / 7), 120 + 40 * Math.cos(y / 9), 90, 255];
  test('a different scene is a cut, a pan is not', () => {
    expect(isCut(grey(scene()), grey((x) => [x * 7, 20, 20, 255]))).toBe(true);
    expect(isCut(grey(scene()), grey(scene(1)))).toBe(false);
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
