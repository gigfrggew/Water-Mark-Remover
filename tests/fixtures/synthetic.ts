import type { Pixels } from '../../src/engine/repair';

export type Paint = (x: number, y: number) => [number, number, number, number];

export function paint(width: number, height: number, at: Paint): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(at(x, y), (y * width + x) * 4);
  return { width, height, data };
}

/** Peak signal-to-noise ratio over the marked pixels only. 40 dB or more looks identical. */
export function psnrInside(a: Pixels, b: Pixels, mask: Uint8Array): number {
  let sum = 0, n = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    for (let c = 0; c < 3; c++) { sum += (a.data[i * 4 + c] - b.data[i * 4 + c]) ** 2; n++; }
  }
  return sum === 0 ? Infinity : 10 * Math.log10(255 ** 2 / (sum / n));
}
