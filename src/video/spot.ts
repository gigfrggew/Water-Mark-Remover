import type { Pixels } from '../engine/repair';
import { Pace } from '../engine/pace';
import type { Mask, Rect } from '../masks/mask';
import { splitMask } from '../masks/regions';
import type { Spot } from './ahead';
import { hide, search, show, type View } from './background';
import { Patch, type PatchOptions } from './patch';

export type SpotOptions = PatchOptions;
type Canvas = OffscreenCanvasRenderingContext2D;

/** Repairs one spot through the whole video: with its real background where other frames show it, and with new picture elsewhere. */
export class SpotRepair {
  private patches: Patch[] = [];
  private mask: Mask | null = null;
  constructor(private readonly frame: { width: number; height: number }, private readonly spot: Spot, private readonly options: SpotOptions) {}

  /** Repairs the frame on `g`. `near` gives this spot in the frames around it. */
  async apply(g: Canvas, mask: Mask, near: (distance: number) => View | null, newScene: boolean) {
    const { area, mark } = this.spot, view = near(0);
    if (!view?.mask.includes(255)) { this.patches = []; this.mask = null; return; }
    const pace = new Pace(this.options.signal), lent = !view.image;
    if (lent) show(view, g.getImageData(area.x, area.y, area.width, area.height));
    const found = await search(view, near, pace);
    if (view.title) mask = this.without(mask, view.title);
    if (found.left < found.hidden.length) {
      const image = g.getImageData(mark.x, mark.y, mark.width, mark.height), rest: Mask = { ...mask, data: new Uint8Array(mask.data) };
      found.hidden.forEach((i, k) => {
        if (!found.count[k]) return;
        const x = i % area.width + area.x, y = Math.floor(i / area.width) + area.y, p = ((y - mark.y) * mark.width + x - mark.x) * 4;
        for (let c = 0; c < 3; c++) image.data[p + c] = found.colour[k * 3 + c];
        rest.data[y * mask.width + x] = 0;
      });
      g.putImageData(image, mark.x, mark.y);
      this.patches = [];
      this.mask = null;
      for (const part of this.within(rest)) await mend(g, new Patch(this.frame, rest, part, this.options), newScene);
    } else {
      if (this.mask !== mask) this.patches = this.within(mask).map((part) => this.patches.find((p) => p.goesOnIn(mask, part)) ?? new Patch(this.frame, mask, part, this.options));
      this.mask = mask;
      for (const patch of this.patches) await mend(g, patch, newScene);
    }
    if (lent) hide(view);
  }

  /** Keeps a title that lies over the picture from being copied into the repair. */
  private without(mask: Mask, title: Uint8Array): Mask {
    const { area } = this.spot, data = new Uint8Array(mask.data);
    for (let y = 0, i = 0; y < area.height; y++) for (let x = 0, p = (y + area.y) * mask.width + area.x; x < area.width; x++, i++, p++) if (title[i] && !data[p]) data[p] = 1;
    return { ...mask, data };
  }

  private within(mask: Mask): Rect[] {
    const { x, y, width, height } = this.spot.mark;
    return splitMask(mask).filter((r) => r.x >= x && r.y >= y && r.x < x + width && r.y < y + height);
  }
}

/** Repairs one marked part of the frame. Only the area around it is read, which is much quicker than the whole frame. */
async function mend(g: Canvas, patch: Patch, newScene: boolean) {
  const { area, mark } = patch, image = g.getImageData(area.x, area.y, area.width, area.height);
  await patch.apply(image as Pixels, newScene);
  g.putImageData(image, area.x, area.y, mark.x - area.x, mark.y - area.y, mark.width, mark.height);
}
