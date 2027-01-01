import { surroundings } from '../engine/fast-fill';
import { AiUnavailable, repair, type Pixels, type RepairOptions } from '../engine/repair';
import { around } from '../image/remove';
import type { Mask, Rect } from '../masks/mask';
import { maskFor } from '../masks/regions';
import { compare, surroundingsOf, takeUp, type Surroundings } from './reuse';

export interface PatchOptions extends RepairOptions {
  /** Told when the AI can't be used. Fast mode then does the rest of the video. */
  onFallback: (why: AiUnavailable) => void;
}

/** Keeps one marked spot repaired from frame to frame. */
export class Patch {
  /** The part of the frame this needs to see. */
  readonly area: Rect;
  private mask: Mask;
  private readonly inside: Rect;
  /** The last real repair, and what surrounded it then. New frames are always compared with this, so small errors can't add up. */
  private made: { colour: Float32Array; seen: Surroundings } | null = null;
  /** What is on screen now. It moves towards the last real repair. */
  private shown: Float32Array | null = null;
  private blend = 1;
  repairs = 0;

  constructor(frame: { width: number; height: number }, whole: Mask, readonly mark: Rect, private readonly options: PatchOptions) {
    this.area = options.mode === 'best' ? around(mark, frame) : surroundings(mark, frame);
    this.mask = maskFor(whole, this.area, mark);
    this.inside = { ...mark, x: mark.x - this.area.x, y: mark.y - this.area.y };
  }

  /** Whether this is still the same spot in another mask. If so, it goes on with what is marked around it there. */
  goesOnIn(whole: Mask, { x, y, width, height }: Rect): boolean {
    const { mark } = this;
    if (x !== mark.x || y !== mark.y || width !== mark.width || height !== mark.height) return false;
    const next = maskFor(whole, this.area, mark);
    if (next.data.some((v, i) => (v === 255) !== (this.mask.data[i] === 255))) return false;
    this.mask = next;
    return true;
  }

  /** Repairs `image`, which shows `area`, in place. */
  async apply(image: Pixels, newScene: boolean): Promise<void> {
    const seen = surroundingsOf(image, this.mask, this.inside), change = this.made && compare(this.made.seen, seen);
    if (!this.made || newScene || !change!.still) {
      const fixed = await this.repair(image);
      this.repairs++;
      this.blend = !this.shown || newScene ? 1 : takeUp(change!.share);
      this.made = { colour: this.read(fixed), seen };
      this.show(image, [0, 0, 0]);
    } else this.show(image, change!.shift);
  }

  private async repair(image: Pixels): Promise<Pixels> {
    try {
      return await repair(image, this.mask, this.options);
    } catch (error) {
      if (!(error instanceof AiUnavailable) || this.options.mode === 'fast') throw error;
      this.options.onFallback(error);
      this.options.mode = 'fast';
      return repair(image, this.mask, this.options);
    }
  }

  private each(run: (pixel: number, at: number) => void) {
    const { x, y, width, height } = this.inside;
    for (let row = 0, at = 0; row < height; row++)
      for (let p = (y + row) * this.mask.width + x, end = p + width; p < end; p++) if (this.mask.data[p] === 255) { run(p * 4, at); at += 3; }
  }

  private read({ data }: Pixels): Float32Array {
    let count = 0;
    this.each(() => { count += 3; });
    const colour = new Float32Array(count);
    this.each((p, at) => { colour[at] = data[p]; colour[at + 1] = data[p + 1]; colour[at + 2] = data[p + 2]; });
    return colour;
  }

  private show(image: Pixels, shift: readonly number[]) {
    const { colour } = this.made!, { blend } = this;
    if (!this.shown || blend === 1) this.shown = colour.slice();
    else for (let i = 0; i < colour.length; i++) this.shown[i] += (colour[i] - this.shown[i]) * blend;
    const shown = this.shown;
    this.each((p, at) => { for (let c = 0; c < 3; c++) image.data[p + c] = shown[at + c] + shift[c]; image.data[p + 3] = 255; });
  }
}
