import type { Point } from '../masks/edits';

export interface Size { width: number; height: number }

/** Where the picture sits on screen: `screen = picture * scale + (x, y)`. */
export interface View { scale: number; x: number; y: number }

const MAX_SCALE = 16;
/** At least this much of the picture always stays on screen. */
const REACH = 48;

export function fit(image: Size, stage: Size, padding: number): View {
  const room = (side: number) => Math.max(1, side - padding * 2);
  const scale = Math.min(1, room(stage.width) / image.width, room(stage.height) / image.height);
  return { scale, x: (stage.width - image.width * scale) / 2, y: (stage.height - image.height * scale) / 2 };
}

export function zoomAt(view: View, factor: number, at: Point, image: Size, stage: Size): View {
  const smallest = fit(image, stage, 0).scale / 2;
  const scale = Math.min(MAX_SCALE, Math.max(smallest, view.scale * factor));
  const spot = toImage(view, at);
  return keepReachable({ scale, x: at.x - spot.x * scale, y: at.y - spot.y * scale }, image, stage);
}

export const pan = (view: View, dx: number, dy: number, image: Size, stage: Size): View =>
  keepReachable({ ...view, x: view.x + dx, y: view.y + dy }, image, stage);

export const toImage = (v: View, p: Point): Point => ({ x: (p.x - v.x) / v.scale, y: (p.y - v.y) / v.scale });
export const toStage = (v: View, p: Point): Point => ({ x: p.x * v.scale + v.x, y: p.y * v.scale + v.y });

function keepReachable(v: View, image: Size, stage: Size): View {
  const within = (start: number, length: number, room: number) => Math.min(room - REACH, Math.max(REACH - length, start));
  return { scale: v.scale, x: within(v.x, image.width * v.scale, stage.width), y: within(v.y, image.height * v.scale, stage.height) };
}
