/** How strongly each colour is held in place. The smaller, the wider a seam is spread: about 1 / sqrt(HOLD) pixels. */
const HOLD = 0.012, ROUNDS = 24, PUSH = 1.5;

/**
 * Hides the steps between pieces that come from different frames, by spreading them out. Detail inside each piece stays.
 * `source` says for each pixel of the area where it came from: 0 is the picture itself, which is never changed.
 */
export function hideSeams(data: Uint8ClampedArray, width: number, source: Int32Array, filled: readonly number[], usable: (i: number) => boolean) {
  const n = filled.length, place = new Int32Array(source.length).fill(-1), height = source.length / width;
  filled.forEach((i, k) => { place[i] = k; });
  // For every filled pixel: the filled neighbours it is tied to, and the steps it has to even out.
  const ties = new Int32Array(n * 4).fill(-1), count = new Float32Array(n), steps = new Float32Array(n * 3), change = new Float32Array(n * 3);
  let any = false;
  for (let k = 0; k < n; k++) {
    const i = filled[k], x = i % width, y = (i - x) / width;
    for (let side = 0; side < 4; side++) {
      const j = side === 0 ? (x ? i - 1 : -1) : side === 1 ? (x < width - 1 ? i + 1 : -1) : side === 2 ? (y ? i - width : -1) : y < height - 1 ? i + width : -1;
      if (j < 0 || place[j] < 0 && !usable(j)) continue;
      count[k]++;
      ties[k * 4 + side] = place[j];
      if (source[i] === source[j]) continue;
      any = true;
      for (let c = 0; c < 3; c++) steps[k * 3 + c] += data[j * 4 + c] - data[i * 4 + c];
    }
  }
  if (!any) return;
  for (let round = 0; round < ROUNDS; round++) {
    for (let t = 0; t < n; t++) {
      const k = round & 1 ? n - 1 - t : t, weight = count[k] + HOLD;
      for (let c = 0; c < 3; c++) {
        let sum = steps[k * 3 + c];
        for (let side = 0; side < 4; side++) { const j = ties[k * 4 + side]; if (j >= 0) sum += change[j * 3 + c]; }
        change[k * 3 + c] += (sum / weight - change[k * 3 + c]) * PUSH;
      }
    }
  }
  for (let k = 0; k < n; k++) for (let c = 0; c < 3; c++) data[filled[k] * 4 + c] += change[k * 3 + c];
}
