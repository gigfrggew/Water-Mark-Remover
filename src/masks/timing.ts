// When each mark in a video is there. Times are in seconds.
import { renderMask, type Edit } from './edits';
import type { Mask, Rect } from './mask';

/** One mark: a box or a stroke, with the strokes painted onto it. */
export interface Timed {
  /** Its place in the list of edits. */
  id: number;
  from: number;
  /** When the last frame that has it begins. Infinity means until the end. */
  to: number;
}

export function marksOf(edits: readonly Edit[]): Timed[] {
  const marks: Timed[] = [];
  edits.forEach((edit, id) => {
    if (edit.kind === 'time') Object.assign(marks.find((m) => m.id === edit.mark) ?? {}, { from: edit.from, to: edit.to });
    else if (edit.kind === 'box' || !edit.erase && edit.joins === undefined) marks.push({ id, from: 0, to: Infinity });
  });
  return marks;
}

/** Whether a mark is there during any of the time from `start` up to `end`. */
export const isOn = ({ from, to }: Timed, start: number, end: number) => from <= end - 1e-6 && to >= start - 1e-6;

/** The drawing that belongs to these marks. Erasing counts for all of them. */
export function drawingOf(edits: readonly Edit[], marks: readonly Timed[]): Edit[] {
  const ids = new Set(marks.map((m) => m.id));
  return edits.filter((edit, i) => edit.kind !== 'time' && (edit.kind === 'stroke' && edit.erase || ids.has((edit.kind === 'stroke' ? edit.joins : undefined) ?? i)));
}

/** What is marked on a frame that is shown from `start` to `end`. */
export const editsAt = (edits: readonly Edit[], start: number, end: number) => drawingOf(edits, marksOf(edits).filter((m) => isOn(m, start, end)));

/** The fullest masks a video can have: one for each moment a mark begins. */
export const fullestMasks = (width: number, height: number, edits: readonly Edit[]): Mask[] =>
  [...new Set(marksOf(edits).map((m) => m.from))].map((time) => renderMask(width, height, editsAt(edits, time, time + 1e-3)));

/** The mark's time after saying that it starts, or ends, with the frame shown from `start` to `end`. */
export function retime(mark: Timed, side: 'from' | 'to', frame: { start: number; end: number }, video: { first: { start: number }; duration: number }): Edit {
  let { from, to } = mark;
  if (side === 'from') {
    from = frame.start <= video.first.start ? 0 : frame.start;
    if (to < from) to = Infinity;
  } else {
    to = frame.end >= video.duration - 1e-3 ? Infinity : frame.start;
    if (from > to) from = 0;
  }
  return { kind: 'time', mark: mark.id, from, to };
}

/** The smallest box around a drawing, without what was erased. */
export function boundsOf(edits: readonly Edit[]): Rect | null {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const edit of edits) {
    if (edit.kind === 'time' || edit.kind === 'stroke' && edit.erase) continue;
    const [points, reach] = edit.kind === 'box' ? [[edit.from, edit.to], 0] : [edit.points, edit.radius];
    for (const { x, y } of points) {
      left = Math.min(left, x - reach); right = Math.max(right, x + reach);
      top = Math.min(top, y - reach); bottom = Math.max(bottom, y + reach);
    }
  }
  return left > right ? null : { x: left, y: top, width: right - left, height: bottom - top };
}

/** Whether two boxes overlap or are no further apart than `gap`. */
export const near = (a: Rect, b: Rect, gap: number) =>
  a.x - gap <= b.x + b.width && b.x - gap <= a.x + a.width && a.y - gap <= b.y + b.height && b.y - gap <= a.y + a.height;
