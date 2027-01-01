// Finds how the picture moved between two frames, by following small corners from one to the other.

/** Where a point goes: x' = a x + b y + c, y' = d x + e y + f. */
export type Move = readonly [a: number, b: number, c: number, d: number, e: number, f: number];
export const STAY: Move = [1, 0, 0, 0, 1, 0];

/** First `one`, then `two`. */
export const joined = (one: Move, two: Move): Move => [
  two[0] * one[0] + two[1] * one[3], two[0] * one[1] + two[1] * one[4], two[0] * one[2] + two[1] * one[5] + two[2],
  two[3] * one[0] + two[4] * one[3], two[3] * one[1] + two[4] * one[4], two[3] * one[2] + two[4] * one[5] + two[5],
];
export function back([a, b, c, d, e, f]: Move): Move {
  const s = 1 / (a * e - b * d);
  return [e * s, -b * s, (b * f - c * e) * s, -d * s, a * s, (c * d - a * f) * s];
}

/** A grey picture and ever smaller copies of it. Big movements are found on the small ones first. */
export interface Grey { width: number; height: number; data: Uint8Array }
const SIZES = 4;

export function greys(rgba: Uint8ClampedArray, width: number, height: number): Grey[] {
  const data = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < data.length; i++, p += 4) data[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
  const all: Grey[] = [{ width, height, data }];
  while (all.length < SIZES && Math.min(all[all.length - 1].width, all[all.length - 1].height) >= 32) all.push(half(all[all.length - 1]));
  return all;
}

function half({ width, height, data }: Grey): Grey {
  const w = width >> 1, h = height >> 1, out = new Uint8Array(w * h);
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0, p = y * 2 * width; x < w; x++, i++, p += 2) out[i] = (data[p] + data[p + 1] + data[p + width] + data[p + width + 1] + 2) >> 2;
  return { width: w, height: h, data: out };
}

/** Half the side of the square that is compared when following a corner. */
const REACH = 7;
const CELL = 14;
/** Softer spots than this are mostly camera noise. */
const FAINTEST = 60;

/** Corners worth following: x, y, x, y… At most one for each small square, so they are spread out. `blocked` pixels are never used. */
export function corners({ width, height, data }: Grey, blocked: Uint8Array, most = 160): Float32Array {
  const found: { x: number; y: number; strength: number }[] = [], edge = REACH + 2;
  for (let top = edge; top < height - edge; top += CELL) {
    for (let left = edge; left < width - edge; left += CELL) {
      let best = 0, bx = 0, by = 0;
      for (let y = top; y < Math.min(height - edge, top + CELL); y += 2) {
        for (let x = left; x < Math.min(width - edge, left + CELL); x += 2) {
          const i = y * width + x;
          if (blocked[i] || blocked[i - 4] || blocked[i + 4] || blocked[i - 4 * width] || blocked[i + 4 * width]) continue;
          let xx = 0, yy = 0, xy = 0;
          for (let v = -3; v <= 3; v += 2) for (let u = -3; u <= 3; u += 2) {
            const j = i + v * width + u, gx = data[j + 1] - data[j - 1], gy = data[j + width] - data[j - width];
            xx += gx * gx; yy += gy * gy; xy += gx * gy;
          }
          // How strongly the picture changes in its least changing direction. An edge alone can slide along itself.
          const strength = (xx + yy - Math.sqrt((xx - yy) ** 2 + 4 * xy * xy)) / 2;
          if (strength > best) { best = strength; bx = x; by = y; }
        }
      }
      if (best > FAINTEST) found.push({ x: bx, y: by, strength: best });
    }
  }
  found.sort((a, b) => b.strength - a.strength);
  return Float32Array.from(found.slice(0, most).flatMap(({ x, y }) => [x, y]));
}

const SIDE = REACH * 2 + 1, patch = new Float32Array(SIDE * SIDE), alongX = new Float32Array(SIDE * SIDE), alongY = new Float32Array(SIDE * SIDE);

/** Follows each corner into another frame, starting from where `guess` puts it. A good guess needs fewer `sizes`. NaN means it was lost. */
export function follow(from: readonly Grey[], to: readonly Grey[], points: Float32Array, guess: Move, sizes = from.length): Float32Array {
  const out = new Float32Array(points.length);
  for (let k = 0; k < points.length; k += 2) {
    const px = points[k], py = points[k + 1];
    let x = guess[0] * px + guess[1] * py + guess[2], y = guess[3] * px + guess[4] * py + guess[5], lost = false;
    for (let size = Math.min(sizes, from.length) - 1; size >= 0 && !lost; size--) {
      const scale = 1 / (1 << size), shift = (scale - 1) / 2, a = from[size], b = to[size];
      const cx = px * scale + shift, cy = py * scale + shift;
      let qx = x * scale + shift, qy = y * scale + shift;
      // On the small copies, squares near the edge don't fit. The next size can still do it.
      if (!fits(a, cx, cy, 1) || !fits(b, qx, qy, 0)) { lost = size === 0; continue; }
      let xx = 0, yy = 0, xy = 0;
      for (let v = 0, n = 0; v < SIDE; v++) for (let u = 0; u < SIDE; u++, n++) {
        const sx = cx + u - REACH, sy = cy + v - REACH;
        patch[n] = at(a, sx, sy);
        const gx = alongX[n] = (at(a, sx + 1, sy) - at(a, sx - 1, sy)) / 2, gy = alongY[n] = (at(a, sx, sy + 1) - at(a, sx, sy - 1)) / 2;
        xx += gx * gx; yy += gy * gy; xy += gx * gy;
      }
      const det = xx * yy - xy * xy;
      if (det < 1e3) { lost = size === 0; continue; }
      let off = 0;
      for (let turn = 0; turn < 12; turn++) {
        if (!fits(b, qx, qy, 0)) { lost = true; break; }
        // Light can change between frames, so only differences from the average count.
        let sum = 0, bx = 0, by = 0, mx = 0, my = 0;
        off = 0;
        for (let v = 0, n = 0; v < SIDE; v++) for (let u = 0; u < SIDE; u++, n++) sum += patch[n] - (now[n] = at(b, qx + u - REACH, qy + v - REACH));
        sum /= SIDE * SIDE;
        for (let n = 0; n < SIDE * SIDE; n++) { const d = patch[n] - now[n] - sum; off += Math.abs(d); bx += d * alongX[n]; by += d * alongY[n]; }
        mx = (yy * bx - xy * by) / det; my = (xx * by - xy * bx) / det;
        qx += mx; qy += my;
        if (mx * mx + my * my < 4e-4) break;
      }
      if (size === 0 && off / (SIDE * SIDE) > 14) lost = true;
      if (!lost) { x = (qx - shift) / scale; y = (qy - shift) / scale; }
    }
    out[k] = lost ? NaN : x; out[k + 1] = lost ? NaN : y;
  }
  return out;
}
const now = new Float32Array(SIDE * SIDE);
const fits = ({ width, height }: Grey, x: number, y: number, more: number) => x >= REACH + more && y >= REACH + more && x < width - REACH - 1 - more && y < height - REACH - 1 - more;
function at({ width, data }: Grey, x: number, y: number): number {
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * width + x0;
  return (data[i] * (1 - fx) + data[i + 1] * fx) * (1 - fy) + (data[i + width] * (1 - fx) + data[i + width + 1] * fx) * fy;
}

/** How far a corner may be from where the move puts it, and the fewest that must agree. */
const AGREE = 1.5, FEWEST = 8;

/**
 * Drops corners that stand still although the camera moves: they belong to a title or logo laid over the picture.
 * `camera` is how the whole frame moved.
 */
export function dropStill(from: Float32Array, to: Float32Array, camera: Move): Float32Array {
  for (let k = 0; k < to.length; k += 2) {
    const x = from[k], y = from[k + 1], expected = Math.hypot(camera[0] * x + camera[1] * y + camera[2] - x, camera[3] * x + camera[4] * y + camera[5] - y);
    if (expected > 1 && Math.hypot(to[k] - x, to[k + 1] - y) < Math.min(0.5, expected / 3)) to[k] = to[k + 1] = NaN;
  }
  return to;
}

/** The same move for a copy of the picture that is `scale` times as large and starts at `left`, `top`. */
export const rescale = ([a, b, c, d, e, f]: Move, scale: number, left: number, top: number): Move => {
  const middle = (scale - 1) / 2; // Pixels are counted from their centres.
  const cx = c * scale + middle - a * middle - b * middle, cy = f * scale + middle - d * middle - e * middle;
  return [a, b, cx + a * left + b * top - left, d, e, cy + d * left + e * top - top];
};

/** The one move that most corners agree on, or null when they don't. Things that move by themselves are outvoted. */
export function agree(from: Float32Array, to: Float32Array): Move | null {
  const ok: number[] = [];
  for (let k = 0; k < to.length; k += 2) if (!Number.isNaN(to[k])) ok.push(k);
  if (ok.length < FEWEST) return null;
  let best: number[] = [], seed = 1;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647; // The same every time, so a repeated job gives the same video.
  for (let turn = 0; turn < 80 && best.length < ok.length * 0.95; turn++) {
    const p = ok[Math.floor(random() * ok.length)], q = ok[Math.floor(random() * ok.length)];
    const dx = from[q] - from[p], dy = from[q + 1] - from[p + 1], length = dx * dx + dy * dy;
    if (length < 400) continue;
    const ex = to[q] - to[p], ey = to[q + 1] - to[p + 1], a = (dx * ex + dy * ey) / length, d = (dx * ey - dy * ex) / length;
    const near = within(from, to, ok, [a, -d, to[p] - a * from[p] + d * from[p + 1], d, a, to[p + 1] - d * from[p] - a * from[p + 1]], AGREE * 2);
    if (near.length > best.length) best = near;
  }
  if (best.length < Math.max(FEWEST, ok.length * 0.35)) return null;
  let move = solve(from, to, best);
  for (let turn = 0; turn < 3 && move; turn++) {
    best = within(from, to, ok, move, AGREE);
    if (best.length < Math.max(FEWEST, ok.length * 0.3)) return null;
    move = solve(from, to, best);
  }
  return move;
}

function within(from: Float32Array, to: Float32Array, which: number[], [a, b, c, d, e, f]: Move, reach: number): number[] {
  return which.filter((k) => Math.hypot(a * from[k] + b * from[k + 1] + c - to[k], d * from[k] + e * from[k + 1] + f - to[k + 1]) < reach);
}

/** The best fit through the chosen corners. It leans a little towards no stretching, which matters when they are all on one side. */
function solve(from: Float32Array, to: Float32Array, which: number[]): Move | null {
  const n = which.length;
  let mx = 0, my = 0, tx = 0, ty = 0;
  for (const k of which) { mx += from[k] / n; my += from[k + 1] / n; tx += to[k] / n; ty += to[k + 1] / n; }
  let xx = 0, yy = 0, xy = 0, xu = 0, yu = 0, xv = 0, yv = 0;
  for (const k of which) {
    const x = from[k] - mx, y = from[k + 1] - my, u = to[k] - tx, v = to[k + 1] - ty;
    xx += x * x; yy += y * y; xy += x * y; xu += x * u; yu += y * u; xv += x * v; yv += y * v;
  }
  if (xx + yy < 1) return null;
  const turnA = (xu + yv) / (xx + yy), turnD = (xv - yu) / (xx + yy), hold = n * 30;
  xx += hold; yy += hold;
  const det = xx * yy - xy * xy;
  const line = (p: number, q: number, towardsX: number, towardsY: number) => {
    const u = p + hold * towardsX, v = q + hold * towardsY;
    return [(u * yy - v * xy) / det, (v * xx - u * xy) / det];
  };
  const [a, b] = line(xu, yu, turnA, -turnD), [d, e] = line(xv, yv, turnD, turnA);
  if (Math.abs(a * e - b * d - 1) > 0.5) return null;
  return [a, b, tx - a * mx - b * my, d, e, ty - d * mx - e * my];
}
