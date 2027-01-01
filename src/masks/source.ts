import type { Pixels } from '../engine/repair';
import type { Mask } from './mask';

/** Says what to remove from each frame of a video. Returning the same object again means nothing has changed. */
export interface MaskSource {
  /** `frame` reads the whole frame, which is slow, so call it only when needed. */
  maskAt(frameIndex: number, frame: () => Pixels): Promise<Mask>;
}

/** One mark for the whole video. */
export const fixedMask = (mask: Mask): MaskSource => ({ maskAt: async () => mask });
