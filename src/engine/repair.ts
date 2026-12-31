import { maskBounds, type Mask } from '../masks/mask';
import { fastFill } from './fast-fill';

/** Plain RGBA pixels. An ImageData fits. */
export interface Pixels { width: number; height: number; data: Uint8ClampedArray }

export interface RepairOptions {
  mode: 'fast';
  signal?: AbortSignal;
  /** Called with 0 to 1 as work completes. */
  onProgress?: (fraction: number) => void;
}

/** Thrown when the mark leaves no picture to rebuild from. */
export class NothingToRepairFrom extends Error {
  override name = 'NothingToRepairFrom';
}

/** Rebuilds the marked pixels. Returns new pixels; unmarked ones are copied across exactly. */
export async function repair(image: Pixels, mask: Mask, opts: RepairOptions): Promise<Pixels> {
  if (image.width !== mask.width || image.height !== mask.height) throw new RangeError('The mask must match the picture size.');
  opts.signal?.throwIfAborted();
  const out: Pixels = { width: image.width, height: image.height, data: new Uint8ClampedArray(image.data) };
  const bounds = maskBounds(mask);
  if (!bounds) return out;
  if (!mask.data.includes(0)) throw new NothingToRepairFrom();
  await fastFill(out, mask, bounds, opts);
  return out;
}
