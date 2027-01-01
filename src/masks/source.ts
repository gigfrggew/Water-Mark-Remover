import type { Pixels } from '../engine/repair';
import { renderMask, type Edit } from './edits';
import type { Mask } from './mask';
import { drawingOf, isOn, marksOf } from './timing';

/** Says what to remove from each frame of a video. Returning the same object again means nothing has changed. */
export interface MaskSource {
  /** `start` and `end` say when the frame is shown, in seconds. `frame` reads the whole frame, which is slow, so call it only when needed. */
  maskAt(when: { start: number; end: number }, frame: () => Pixels): Promise<Mask>;
}

/** Marks that stay in one place, each during its own time. */
export function timedMask(width: number, height: number, edits: readonly Edit[]): MaskSource {
  const marks = marksOf(edits);
  let shown = '', mask: Mask | null = null;
  return {
    async maskAt({ start, end }) {
      const now = marks.filter((m) => isOn(m, start, end)), key = now.map((m) => m.id).join();
      if (!mask || key !== shown) { mask = renderMask(width, height, drawingOf(edits, now)); shown = key; }
      return mask;
    },
  };
}
