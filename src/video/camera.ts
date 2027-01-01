import { agree, corners, follow, greys, STAY, type Grey, type Move } from './motion';

/** The longest side of the small frame that the camera is followed on. */
export const SMALL = 480;

/** Follows the camera over whole frames, made small. Titles and marks take up little of those, so they can't pass for the scene. */
export class Camera {
  private before: Grey[] | null = null;
  /** `blocked` marks the small pixels that are covered. */
  next(small: { width: number; height: number; data: Uint8ClampedArray }, blocked: Uint8Array, cut: boolean): Move | null {
    const now = greys(small.data, small.width, small.height), { before } = this;
    this.before = now;
    if (!before || cut) return null;
    const points = corners(before[0], blocked);
    return agree(points, follow(before, now, points, STAY));
  }
}
