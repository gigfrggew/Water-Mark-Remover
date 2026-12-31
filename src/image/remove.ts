import { repair } from '../engine/repair';
import { renderMask, type Edit } from '../masks/edits';
import { maskBounds } from '../masks/mask';
import { newCanvas } from './open';

/** Picture kept around the mark for the repair to learn from. */
const SURROUNDINGS = 64;

/**
 * Returns a cleaned copy, leaving `source` as it was.
 * Only the area around the marks is read into memory, so large photos stay affordable on phones.
 */
export async function removeMarked(source: HTMLCanvasElement, edits: readonly Edit[], signal?: AbortSignal): Promise<HTMLCanvasElement> {
  const { width, height } = source;
  const mask = renderMask(width, height, edits);
  const bounds = maskBounds(mask);
  const cleaned = newCanvas(width, height);
  const g = cleaned.getContext('2d')!;
  g.drawImage(source, 0, 0);
  if (!bounds) return cleaned;

  const x = Math.max(0, bounds.x - SURROUNDINGS), y = Math.max(0, bounds.y - SURROUNDINGS);
  const w = Math.min(width, bounds.x + bounds.width + SURROUNDINGS) - x;
  const h = Math.min(height, bounds.y + bounds.height + SURROUNDINGS) - y;
  const part = { width: w, height: h, data: new Uint8Array(w * h) };
  for (let row = 0; row < h; row++) {
    const from = (y + row) * width + x;
    part.data.set(mask.data.subarray(from, from + w), row * w);
  }
  const repaired = await repair(g.getImageData(x, y, w, h), part, { mode: 'fast', signal });
  const pixels = g.createImageData(w, h);
  pixels.data.set(repaired.data);
  g.putImageData(pixels, x, y);
  return cleaned;
}
