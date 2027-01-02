/**
 * The part of the AI that depends on the size of the picture: tables of waves, and a few shapes. Everything else in it works at any size,
 * so these are handed over together with the picture. Shared with scripts/simplify-model.mjs, which checks them against the original model.
 * @param {number} height of the picture, a multiple of 16
 * @param {number} width of the picture, a multiple of 16
 * @returns {Record<string, { dims: number[], data: Float32Array | BigInt64Array }>}
 */
export function waves(height, width) {
  // The AI looks for waves in a picture that it has made eight times smaller. Across, half of them say it all.
  const h = height / 8, w = width / 8, half = w / 2 + 1, CHANNELS = 192;
  /** @param {(angle: number) => number} wave @param {number} rows @param {number} columns */
  const table = (wave, rows, columns) => {
    const data = new Float32Array(rows * columns);
    for (let y = 0, i = 0; y < rows; y++) for (let x = 0; x < columns; x++, i++) data[i] = wave(2 * Math.PI * ((x * y) % rows) / rows);
    return { dims: [rows, columns], data };
  };
  const shape = (/** @type {number[]} */ ...sizes) => ({ dims: [sizes.length], data: BigInt64Array.from(sizes, BigInt) });
  const one = (/** @type {number} */ value) => ({ dims: [], data: Float32Array.of(value) });
  const minus = (/** @type {number} */ angle) => -Math.sin(angle);
  return {
    halfCos: table(Math.cos, w, half), halfSin: table(minus, w, half),
    downCos: table(Math.cos, h, h), downSin: table(Math.sin, h, h), downMinus: table(minus, h, h),
    acrossCos: table(Math.cos, w, w), acrossSin: table(Math.sin, w, w),
    downRoot: one(Math.sqrt(h)), acrossRoot: one(Math.sqrt(w)),
    downRows: shape(h, -1), acrossRows: shape(w, -1), halfColumns: shape(-1, CHANNELS * half), downColumns: shape(-1, CHANNELS * h),
    downBlocks: shape(h, 1, CHANNELS, half), acrossBlocks: shape(w, 1, CHANNELS, h),
    bothWaves: shape(0, CHANNELS * 2, h, half), eitherWaves: shape(0, 0, h, half),
  };
}
