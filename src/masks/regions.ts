import { maskBounds, type Mask, type Rect } from './mask';

/** Marks closer than about this are repaired together. */
const CELL = 24;
const LARGEST = 1024;

/**
 * Splits the marks into areas that can be repaired one after another, so memory depends on
 * the size of each mark and not on how far apart they are.
 */
export function splitMask(mask: Mask): Rect[] {
  const columns = Math.ceil(mask.width / CELL), rows = Math.ceil(mask.height / CELL);
  const cells = new Uint8Array(columns * rows);
  for (let y = 0; y < mask.height; y++) {
    const row = mask.data.subarray(y * mask.width, (y + 1) * mask.width);
    for (let x = row.indexOf(255); x >= 0;) {
      const column = Math.floor(x / CELL);
      cells[Math.floor(y / CELL) * columns + column] = 1;
      x = row.indexOf(255, (column + 1) * CELL);
    }
  }

  const areas: Rect[] = [];
  for (let start = 0; start < cells.length; start++) {
    if (!cells[start]) continue;
    let left = columns, right = 0, top = rows, bottom = 0;
    const queue = [start];
    cells[start] = 0;
    while (queue.length) {
      const cell = queue.pop()!, cx = cell % columns, cy = (cell - cx) / columns;
      left = Math.min(left, cx); right = Math.max(right, cx); top = Math.min(top, cy); bottom = Math.max(bottom, cy);
      for (let y = Math.max(0, cy - 1); y <= Math.min(rows - 1, cy + 1); y++) {
        for (let x = Math.max(0, cx - 1); x <= Math.min(columns - 1, cx + 1); x++) {
          if (cells[y * columns + x]) { cells[y * columns + x] = 0; queue.push(y * columns + x); }
        }
      }
    }
    const whole = tighten(mask, { x: left * CELL, y: top * CELL, width: (right - left + 1) * CELL, height: (bottom - top + 1) * CELL })!;
    for (let y = whole.y; y < whole.y + whole.height; y += LARGEST) {
      for (let x = whole.x; x < whole.x + whole.width; x += LARGEST) {
        const piece = tighten(mask, { x, y, width: Math.min(LARGEST, whole.x + whole.width - x), height: Math.min(LARGEST, whole.y + whole.height - y) });
        if (piece) areas.push(piece);
      }
    }
  }
  return areas;
}

/** The mask for one area, with marks outside `mark` set aside for their own turn. */
export function maskFor(mask: Mask, area: Rect, mark: Rect): Mask {
  const part = cropMask(mask, area), left = mark.x - area.x, top = mark.y - area.y;
  for (let y = 0, i = 0; y < area.height; y++)
    for (let x = 0; x < area.width; x++, i++)
      if (part.data[i] && (x < left || y < top || x >= left + mark.width || y >= top + mark.height)) part.data[i] = 1;
  return part;
}

/** Copies part of a mask. */
function cropMask(mask: Mask, { x, y, width, height }: Rect): Mask {
  const data = new Uint8Array(width * height);
  for (let row = 0; row < height; row++) {
    const from = (y + row) * mask.width + x;
    data.set(mask.data.subarray(from, from + width), row * width);
  }
  return { width, height, data };
}

function tighten(mask: Mask, area: Rect): Rect | null {
  const inside = { ...area, width: Math.min(area.width, mask.width - area.x), height: Math.min(area.height, mask.height - area.y) };
  const found = maskBounds(cropMask(mask, inside));
  return found && { ...found, x: found.x + inside.x, y: found.y + inside.y };
}
