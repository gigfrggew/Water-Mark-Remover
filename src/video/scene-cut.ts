/** A tiny grey copy of a frame, enough to notice that the video jumped to another scene. */
export const THUMB = { width: 32, height: 18 };
const JUMP = 24;

export function greyOf(data: Uint8ClampedArray): Float32Array {
  return Float32Array.from({ length: data.length / 4 }, (_, i) => data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114);
}

/** Whether two frames in a row belong to different scenes. */
export function isCut(before: Float32Array, now: Float32Array): boolean {
  let moved = 0;
  for (let i = 0; i < now.length; i++) moved += Math.abs(now[i] - before[i]);
  return moved / now.length > JUMP;
}
