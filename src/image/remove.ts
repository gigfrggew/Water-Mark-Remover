import { surroundings } from '../engine/fast-fill';
import { Pace } from '../engine/pace';
import { AiUnavailable, NothingToRepairFrom, repair, type RepairOptions } from '../engine/repair';
import { takeOff } from '../engine/see-through';
import { renderMask, type Edit } from '../masks/edits';
import { cropMask, maskBounds, type Mask, type Rect } from '../masks/mask';
import { maskFor, splitMask } from '../masks/regions';
import { newCanvas } from './open';

/** Thrown when the marks cover no part of the picture, for example after erasing them all. */
export class NothingMarked extends Error {
  override name = 'NothingMarked';
}

export interface RemoveOptions extends Partial<Pick<RepairOptions, 'mode' | 'signal' | 'onProgress' | 'onStatus' | 'painter'>> {
  /** Told once when the AI can't be used and Fast mode takes over. */
  onFallback?: (why: AiUnavailable) => void;
}

/** Up to this many pixels, all marks are studied as one watermark. More would take too much memory on phones. */
const TOGETHER = 2_000_000;

/** Enough picture around any mark for the AI to work at full detail. */
const AI_MARGIN = 256;

/** The mark and enough picture around it for the AI. */
export function around(mark: Rect, picture: { width: number; height: number }): Rect {
  const x = Math.max(0, mark.x - AI_MARGIN), y = Math.max(0, mark.y - AI_MARGIN);
  return { x, y, width: Math.min(picture.width, mark.x + mark.width + AI_MARGIN) - x, height: Math.min(picture.height, mark.y + mark.height + AI_MARGIN) - y };
}

/**
 * Returns a cleaned copy, leaving `source` as it was.
 * Reads only the area around one mark at a time, so large photos stay affordable on phones.
 */
export async function removeMarked(source: HTMLCanvasElement, edits: readonly Edit[], opts: RemoveOptions = {}): Promise<HTMLCanvasElement> {
  const { width, height } = source;
  const mask = renderMask(width, height, edits);
  const marked = maskBounds(mask);
  if (!marked) throw new NothingMarked();
  if (!mask.data.includes(0)) throw new NothingToRepairFrom();

  const cleaned = newCanvas(width, height);
  let mode = opts.mode ?? 'fast', done = 0;
  try {
    const g = cleaned.getContext('2d')!;
    g.drawImage(source, 0, 0);
    // A see-through watermark still has the picture under it, which is better than anything painted new.
    for (const part of marked.width * marked.height > TOGETHER ? splitMask(mask) : [marked]) await bringBack(g, mask, part, new Pace(opts.signal));
    const marks = splitMask(mask), total = marks.reduce((sum, m) => sum + m.width * m.height, 0);
    for (const mark of marks) {
      const size = mark.width * mark.height, onProgress = (share: number) => opts.onProgress?.((done + share * size) / total);
      const attempt = () => {
        const area = mode === 'best' ? around(mark, source) : surroundings(mark, source);
        return repair(g.getImageData(area.x, area.y, area.width, area.height), maskFor(mask, area, mark), { ...opts, mode, onProgress })
          .then((repaired) => ({ area, repaired }));
      };
      const { area, repaired } = await attempt().catch((error) => {
        if (!(error instanceof AiUnavailable)) throw error;
        mode = 'fast';
        opts.onFallback?.(error);
        return attempt();
      });
      const pixels = g.createImageData(area.width, area.height);
      pixels.data.set(repaired.data);
      // From here on this mark counts as picture, so the next one can learn from it.
      g.putImageData(pixels, area.x, area.y, mark.x - area.x, mark.y - area.y, mark.width, mark.height);
      for (let y = mark.y; y < mark.y + mark.height; y++) mask.data.fill(0, y * width + mark.x, y * width + mark.x + mark.width);
      done += size;
    }
    return cleaned;
  } catch (error) {
    cleaned.width = cleaned.height = 0;
    throw error;
  }
}

/** Takes a see-through watermark off one part, and unmarks what needs no painting any more. */
async function bringBack(g: CanvasRenderingContext2D, mask: Mask, part: Rect, pace: Pace) {
  const edge = 8, x = Math.max(0, part.x - edge), y = Math.max(0, part.y - edge);
  const area = { x, y, width: Math.min(mask.width, part.x + part.width + edge) - x, height: Math.min(mask.height, part.y + part.height + edge) - y };
  const image = g.getImageData(x, y, area.width, area.height);
  const left = await takeOff(image, cropMask(mask, area), { ...part, x: part.x - x, y: part.y - y }, pace);
  if (!left) return;
  g.putImageData(image, x, y);
  for (let row = 0; row < area.height; row++) mask.data.set(left.data.subarray(row * area.width, (row + 1) * area.width), (y + row) * mask.width + x);
}
