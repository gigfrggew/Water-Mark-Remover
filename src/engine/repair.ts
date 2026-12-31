import { maskBounds, type Mask } from '../masks/mask';
import { bestFill, suitsFastFill, type Painter } from './best-fill';
import { fastFill } from './fast-fill';
import { paint } from './lama';

/** Plain RGBA pixels. An ImageData fits. */
export interface Pixels { width: number; height: number; data: Uint8ClampedArray }

/** `fast` copies from the rest of the picture. `best` has the AI paint something new. */
export type Mode = 'fast' | 'best';

/** What the AI is doing before it can paint. `done` is a share from 0 to 1. */
export type AiStatus = { step: 'download'; done: number } | { step: 'prepare' } | { step: 'paint' };

export interface RepairOptions {
  mode: Mode;
  signal?: AbortSignal;
  /** Called with 0 to 1 as work completes. */
  onProgress?: (fraction: number) => void;
  onStatus?: (status: AiStatus) => void;
  /** What paints in `best` mode. The on-device AI unless given. */
  painter?: Painter;
}

/** Thrown when the mark leaves no picture to rebuild from. */
export class NothingToRepairFrom extends Error {
  override name = 'NothingToRepairFrom';
}

/** Thrown when the AI can't be used. Fast mode still can. */
export class AiUnavailable extends Error {
  override name = 'AiUnavailable';
  constructor(readonly reason: 'download' | 'device', options?: ErrorOptions) { super(reason, options); }
}

/** Rebuilds the marked pixels. Returns new pixels; unmarked ones are copied across exactly. */
export async function repair(image: Pixels, mask: Mask, opts: RepairOptions): Promise<Pixels> {
  if (image.width !== mask.width || image.height !== mask.height) throw new RangeError('The mask must match the picture size.');
  opts.signal?.throwIfAborted();
  const out: Pixels = { width: image.width, height: image.height, data: new Uint8ClampedArray(image.data) };
  const bounds = maskBounds(mask);
  if (!bounds) return out;
  if (!mask.data.includes(0)) throw new NothingToRepairFrom();
  if (opts.mode === 'fast' || suitsFastFill(image, mask, bounds)) await fastFill(out, mask, bounds, opts);
  else await bestFill(out, mask, bounds, opts.painter ?? paint, opts);
  return out;
}
