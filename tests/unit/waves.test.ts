import { expect, test } from 'vitest';
import { waves } from '../../src/engine/waves.js';

test.each([[256, 256], [256, 512], [512, 256], [480, 352], [352, 480]])('the tables for a picture of %i x %i fit together', (height, width) => {
  const made = waves(height, width);
  for (const [name, { dims, data }] of Object.entries(made)) {
    expect(data.length, name).toBe(dims.reduce((a, b) => a * b, 1));
    for (const v of data) if (!Number.isFinite(Number(v))) throw new Error(`${name} is not a number`);
  }
  // Every row of a sine and cosine table describes one circle.
  const { halfCos, halfSin } = made;
  halfCos.data.forEach((c, i) => { if (halfCos.data.length === halfSin.data.length) expect(Math.abs(Math.hypot(Number(c), Number(halfSin.data[i])) - Math.abs(Math.hypot(Number(halfCos.data[0]), Number(halfSin.data[0]))))).toBeLessThan(1e-4); });
});
