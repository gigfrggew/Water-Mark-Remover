import type { Mask } from './mask';

export interface Point { x: number; y: number }

/** One mark, in picture pixels. Kept as shapes, not pixels, so undo stays cheap on phones. */
export type Edit =
  | { kind: 'box'; from: Point; to: Point }
  | { kind: 'stroke'; points: Point[]; radius: number; erase: boolean };

export function renderMask(width: number, height: number, edits: readonly Edit[]): Mask {
  const mask: Mask = { width, height, data: new Uint8Array(width * height) };
  for (const edit of edits) {
    if (edit.kind === 'box') fillBox(mask, edit.from, edit.to);
    else fillStroke(mask, edit.points, edit.radius, edit.erase ? 0 : 255);
  }
  return mask;
}

const clamp = (v: number, max: number) => Math.min(max, Math.max(0, v));

function fillBox({ width, height, data }: Mask, a: Point, b: Point) {
  const x0 = clamp(Math.floor(Math.min(a.x, b.x)), width), x1 = clamp(Math.ceil(Math.max(a.x, b.x)), width);
  const y0 = clamp(Math.floor(Math.min(a.y, b.y)), height), y1 = clamp(Math.ceil(Math.max(a.y, b.y)), height);
  for (let y = y0; y < y1; y++) data.fill(255, y * width + x0, y * width + x1);
}

function fillStroke(mask: Mask, points: Point[], radius: number, value: number) {
  for (let i = 0; i < points.length; i++) fillCapsule(mask, points[Math.max(0, i - 1)], points[i], radius, value);
}

/** Every pixel whose centre lies within `radius` of the line from a to b. */
function fillCapsule({ width, height, data }: Mask, a: Point, b: Point, radius: number, value: number) {
  const x0 = clamp(Math.floor(Math.min(a.x, b.x) - radius), width), x1 = clamp(Math.ceil(Math.max(a.x, b.x) + radius), width);
  const y0 = clamp(Math.floor(Math.min(a.y, b.y) - radius), height), y1 = clamp(Math.ceil(Math.max(a.y, b.y) + radius), height);
  const dx = b.x - a.x, dy = b.y - a.y, length2 = dx * dx + dy * dy, r2 = radius * radius;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const px = x + 0.5 - a.x, py = y + 0.5 - a.y;
      const t = length2 ? Math.min(1, Math.max(0, (px * dx + py * dy) / length2)) : 0;
      if ((px - t * dx) ** 2 + (py - t * dy) ** 2 <= r2) data[y * width + x] = value;
    }
  }
}
