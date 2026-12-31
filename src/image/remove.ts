import { surroundings } from '../engine/fast-fill';
import { NothingToRepairFrom, repair } from '../engine/repair';
import { renderMask, type Edit } from '../masks/edits';
import { maskFor, splitMask } from '../masks/regions';
import { newCanvas } from './open';

/** Thrown when the marks cover no part of the picture, for example after erasing them all. */
export class NothingMarked extends Error {
  override name = 'NothingMarked';
}

/**
 * Returns a cleaned copy, leaving `source` as it was.
 * Reads only the area around one mark at a time, so large photos stay affordable on phones.
 */
export async function removeMarked(source: HTMLCanvasElement, edits: readonly Edit[], signal?: AbortSignal): Promise<HTMLCanvasElement> {
  const { width, height } = source;
  const mask = renderMask(width, height, edits);
  const marks = splitMask(mask);
  if (!marks.length) throw new NothingMarked();
  if (!mask.data.includes(0)) throw new NothingToRepairFrom();

  const cleaned = newCanvas(width, height);
  try {
    const g = cleaned.getContext('2d')!;
    g.drawImage(source, 0, 0);
    for (const mark of marks) {
      const area = surroundings(mark, source), part = maskFor(mask, area, mark);
      const repaired = await repair(g.getImageData(area.x, area.y, area.width, area.height), part, { mode: 'fast', signal });
      const pixels = g.createImageData(area.width, area.height);
      pixels.data.set(repaired.data);
      // From here on this mark counts as picture, so the next one can learn from it.
      g.putImageData(pixels, area.x, area.y, mark.x - area.x, mark.y - area.y, mark.width, mark.height);
      for (let y = mark.y; y < mark.y + mark.height; y++) mask.data.fill(0, y * width + mark.x, y * width + mark.x + mark.width);
    }
    return cleaned;
  } catch (error) {
    cleaned.width = cleaned.height = 0;
    throw error;
  }
}
