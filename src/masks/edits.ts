import type { Mask } from './mask';

export interface Point { x: number; y: number }

/** One mark, in picture pixels. Kept as shapes, not pixels, so undo stays cheap on phones. */
export type Edit =
  | { kind: 'box'; from: Point; to: Point }
  /** `joins` is the place in the list of the mark this is painted onto. Without it, the stroke is a mark of its own. */
  | { kind: 'stroke'; points: Point[]; radius: number; erase: boolean; joins?: number }
  /** Videos only: when the mark at place `mark` in the list is there. Being an edit, it can be undone like the rest. */
  | { kind: 'time'; mark: number; from: number; to: number };

export function renderMask(width: number, height: number, edits: readonly Edit[]): Mask {
  const mask: Mask = { width, height, data: new Uint8Array(width * height) };
  for (const edit of edits) {
    if (edit.kind === 'box') fillBox(mask, edit.from, edit.to);
    else if (edit.kind === 'stroke') fillStroke(mask, edit.points, edit.radius, edit.erase ? 0 : 255);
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

/** Every pixel whose centre lies within `radius` of the line from a to b, filled a row at a time. */
function fillCapsule({ width, height, data }: Mask, a: Point, b: Point, radius: number, value: number) {
  const y0 = clamp(Math.floor(Math.min(a.y, b.y) - radius), height), y1 = clamp(Math.ceil(Math.max(a.y, b.y) + radius), height);
  const dx = b.x - a.x, dy = b.y - a.y, length2 = dx * dx + dy * dy, reach = radius * Math.sqrt(length2);
  for (let y = y0; y < y1; y++) {
    let left = Infinity, right = -Infinity;
    for (const end of [a, b]) {
      const half2 = radius * radius - (y + 0.5 - end.y) ** 2;
      if (half2 < 0) continue;
      left = Math.min(left, end.x - Math.sqrt(half2));
      right = Math.max(right, end.x + Math.sqrt(half2));
    }
    if (length2) {
      // The straight middle part: between the two ends, and no further than the radius from the line.
      const py = y + 0.5 - a.y;
      const [s0, s1] = between(dx, py * dy, 0, length2), [c0, c1] = between(dy, -py * dx, -reach, reach);
      const from = Math.max(s0, c0), to = Math.min(s1, c1);
      if (from <= to) { left = Math.min(left, a.x + from); right = Math.max(right, a.x + to); }
    }
    const x0 = clamp(Math.ceil(left - 0.5), width), x1 = clamp(Math.floor(right - 0.5) + 1, width);
    if (x0 < x1) data.fill(value, y * width + x0, y * width + x1);
  }
}

/** The x values for which `slope * x + offset` lies between low and high. */
function between(slope: number, offset: number, low: number, high: number): [number, number] {
  if (Math.abs(slope) < 1e-9) return offset >= low && offset <= high ? [-Infinity, Infinity] : [Infinity, -Infinity];
  const p = (low - offset) / slope, q = (high - offset) / slope;
  return p < q ? [p, q] : [q, p];
}

/** Drops points too close together to change the shape. A fast mouse reports a thousand a second. */
export function thin(points: readonly Point[], radius: number): Point[] {
  const step = Math.max(0.5, radius / 8), kept = [points[0]];
  for (const p of points.slice(1, -1)) {
    const last = kept[kept.length - 1];
    if (Math.hypot(p.x - last.x, p.y - last.y) >= step) kept.push(p);
  }
  if (points.length > 1) kept.push(points[points.length - 1]);
  return kept;
}
