import { VideoSampleSink } from 'mediabunny';
import type { Mask, Rect } from '../masks/mask';
import { maskFor } from '../masks/regions';
import type { MaskSource } from '../masks/source';
import { covered, DISTANCES, NOTICED, hide, settle, viewOf, type Covered, type View } from './background';
import { Camera, SMALL } from './camera';
import { rescale, type Move } from './motion';
import type { OpenedVideo } from './open';
import { greyOf, isCut, THUMB } from './scene-cut';

/** How many frames are looked at before and after each one. */
const REACH = DISTANCES[DISTANCES.length - 1];
/** The memory that the kept pictures may take, in bytes. */
const ROOM = (navigator as { deviceMemory?: number }).deviceMemory! <= 4 || matchMedia('(pointer: coarse)').matches ? 50e6 : 110e6;

/** What one pixel of a kept picture takes: its colour, the grey copies, and what can't be used. */
const BYTES = 6.5;

/** One area that is followed through the video: a mark, and enough around it to see its background come and go. */
export interface Spot { mark: Rect; area: Rect }

/** The background has to move out from behind a mark to be seen, and the short way is enough. */
export function areaFor(mark: Rect, { width, height }: { width: number; height: number }): Rect {
  const margin = Math.min(320, Math.min(mark.width, mark.height) + 64), x = Math.max(0, mark.x - margin), y = Math.max(0, mark.y - margin);
  return { x, y, width: Math.min(width, mark.x + mark.width + margin) - x, height: Math.min(height, mark.y + mark.height + margin) - y };
}

/** Marks often fade in and out, so this many frames before a start and after an end are not trusted. */
const FADE = 8;

interface Frame { start: number; mask: Mask; cut: boolean; views: View[] }

/** Reads the video a little ahead of the repair, and keeps the surroundings of each mark from the frames nearby. */
export class Ahead {
  private readonly frames: Frame[] = [];
  /** Which frame of the reading the first kept one is. */
  private first = 0;
  private over = false;
  private readonly samples: ReturnType<VideoSampleSink['samples']>;
  private readonly camera = new Camera();
  private readonly canvases: OffscreenCanvasRenderingContext2D[];
  private readonly small: OffscreenCanvasRenderingContext2D;
  private readonly thumb: OffscreenCanvasRenderingContext2D;
  private readonly scale: number;
  private before: Float32Array | null = null;
  /** What was marked until a moment ago. */
  private gone: { spot: number; blocked: Uint8Array; left: number }[] = [];
  private seen: { mask: Mask; spots: Covered[]; small: Uint8Array } | null = null;
  /** Only one in so many frames keeps its picture. */
  private readonly every: number;

  /** `rate` is how many frames the video has each second. */
  constructor(private readonly video: OpenedVideo, private readonly masks: MaskSource, readonly spots: readonly Spot[], from: number, rate: number) {
    this.samples = new VideoSampleSink(video.track).samples(Math.max(video.first.start, from - REACH / rate));
    const canvas = (width: number, height: number) => new OffscreenCanvas(width, height).getContext('2d', { alpha: false, willReadFrequently: true })!;
    this.scale = Math.max(1, Math.max(video.width, video.height) / SMALL);
    this.small = canvas(Math.round(video.width / this.scale), Math.round(video.height / this.scale));
    this.thumb = canvas(THUMB.width, THUMB.height);
    this.canvases = spots.map(({ area }) => canvas(area.width, area.height));
    const size = spots.reduce((sum, { area }) => sum + area.width * area.height, 0);
    this.every = Math.ceil(size * BYTES * (REACH * 2 + 1) / ROOM) || 1;
  }

  /** The frame that starts at `start`, and a way to see the ones around it. */
  async at(start: number): Promise<{ frame: Frame; near: (spot: number) => (distance: number) => View | null }> {
    let i = -1;
    while ((i = this.frames.findIndex((f) => f.start >= start - 1e-6)) < 0 && !this.over) await this.read();
    if (i < 0) i = this.frames.length - 1;
    while (this.frames.length <= i + REACH + NOTICED && !this.over) await this.read();
    const extra = i - REACH;
    if (extra > 0) { this.frames.splice(0, extra); this.first += extra; i -= extra; }
    return { frame: this.frames[i], near: (spot) => (distance) => (Math.abs(distance) <= REACH ? this.frames[i + distance]?.views[spot] ?? null : null) };
  }

  private async read() {
    const { value: sample, done } = await this.samples.next();
    if (done) { this.over = true; this.settleUpTo(this.frames.length); return; }
    const { video, spots } = this, { width, height } = this.small.canvas;
    try {
      sample.draw(this.small, 0, 0, width, height);
      this.thumb.drawImage(this.small.canvas, 0, 0, THUMB.width, THUMB.height);
      const grey = greyOf(this.thumb.getImageData(0, 0, THUMB.width, THUMB.height).data), cut = !!this.before && isCut(this.before, grey);
      this.before = grey;
      const mask = await this.masks.maskAt({ start: sample.timestamp, end: sample.timestamp + sample.duration }, () => {
        const whole = new OffscreenCanvas(video.width, video.height).getContext('2d')!;
        sample.draw(whole, 0, 0, video.width, video.height);
        return whole.getImageData(0, 0, video.width, video.height);
      });
      if (this.seen?.mask !== mask) this.seen = { mask, spots: spots.map(({ mark, area }) => covered(maskFor(mask, area, mark).data, area.width)), small: this.shrink(mask) };
      const camera = spots.length ? this.camera.next(this.small.getImageData(0, 0, width, height), this.seen.small, cut) : null;
      if (cut) this.settleUpTo(this.frames.length);
      const last = this.frames.at(-1), n = this.first + this.frames.length;
      const views = spots.map(({ area }, i) => {
        const g = this.canvases[i];
        sample.draw(g, area.x, area.y, area.width, area.height, 0, 0, area.width, area.height);
        return viewOf(g.getImageData(0, 0, area.width, area.height), this.seen!.spots[i], cut || !last ? null : last.views[i], camera && this.place(camera, area));
      });
      if (cut) this.gone = [];
      else if (last && last.mask !== mask) this.distrust(last.views, views);
      this.gone = this.gone.filter(({ left }) => left > 0);
      for (const g of this.gone) { g.left--; add(views[g.spot], g.blocked); }
      this.frames.push({ start: sample.timestamp, mask, cut, views });
      this.settleUpTo(this.frames.length - NOTICED);
      // The newest picture is always needed, to see how the next one moved.
      if ((n - 1) % this.every) last?.views.forEach(hide);
    } finally { sample.close(); }
  }

  /** Called when something starts or ends between two frames. */
  private distrust(before: View[], now: View[]) {
    now.forEach((view, spot) => {
      if (view.mask === before[spot].mask) return;
      this.gone.push({ spot, blocked: before[spot].blocked, left: FADE });
      for (let i = this.frames.length - 1; i >= Math.max(0, this.frames.length - FADE) && !this.frames[i + 1]?.cut; i--) add(this.frames[i].views[spot], view.blocked);
    });
  }

  /** Marks what stood still in the frames before `end`, as seen from the newest frame. */
  private settleUpTo(end: number) {
    const last = this.frames.at(-1)?.views.map((view) => ({ ...view }));
    for (let i = end - 1; i >= 0 && this.frames[i].views.some((v) => v.stuck); i--) {
      this.frames[i].views.forEach((view, k) => settle(view, last![k]));
      for (const view of this.frames[i].views) view.stuck = undefined;
    }
  }

  private place(camera: Move, area: Rect): Move { return rescale(camera, this.scale, area.x, area.y); }

  private shrink(mask: Mask): Uint8Array {
    const { width, height } = this.small.canvas, out = new Uint8Array(width * height);
    for (let y = 0; y < mask.height; y++) for (let x = 0, i = y * mask.width; x < mask.width; x++, i++)
      if (mask.data[i]) out[Math.min(height - 1, Math.floor(y / this.scale)) * width + Math.min(width - 1, Math.floor(x / this.scale))] = 1;
    return out;
  }

  async close() { await this.samples.return?.(); this.frames.length = 0; }
}

/** Takes more pixels of a frame out of use. */
function add(view: View, blocked: Uint8Array) { view.blocked = view.blocked.map((v, i) => v | blocked[i]); }
