/** Which pixels to remove. 255 means remove, 0 means keep. Anything else is another mark: neither removed now nor copied from. */
export interface Mask { width: number; height: number; data: Uint8Array }

export interface Rect { x: number; y: number; width: number; height: number }

/** The smallest rectangle holding every marked pixel, or null when nothing is marked. */
export function maskBounds({ width, height, data }: Mask): Rect | null {
  let left = width, right = -1, top = -1, bottom = -1;
  for (let y = 0; y < height; y++) {
    const row = data.subarray(y * width, (y + 1) * width);
    const first = row.indexOf(255);
    if (first < 0) continue;
    if (top < 0) top = y;
    bottom = y;
    left = Math.min(left, first);
    right = Math.max(right, row.lastIndexOf(255));
  }
  return top < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/** Copies part of a mask. */
export function cropMask(mask: Mask, { x, y, width, height }: Rect): Mask {
  const data = new Uint8Array(width * height);
  for (let row = 0; row < height; row++) {
    const from = (y + row) * mask.width + x;
    data.set(mask.data.subarray(from, from + width), row * width);
  }
  return { width, height, data };
}
