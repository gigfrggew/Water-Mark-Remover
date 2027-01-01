import { MkvOutputFormat, NullTarget, Output, VideoSample, VideoSampleSink, VideoSampleSource } from 'mediabunny';
import type { AiUnavailable, Mode, Pixels, RepairOptions } from '../engine/repair';
import type { Mask } from '../masks/mask';
import { splitMask } from '../masks/regions';
import type { MaskSource } from '../masks/source';
import { join } from './mux';
import type { OpenedVideo } from './open';
import type { Part, PartShelf } from './parts';
import { Patch, type PatchOptions } from './patch';
import { greyOf, isCut, THUMB } from './scene-cut';

/** A piece is closed after this much video, or this much waiting, whichever comes first. Little is lost when work stops. */
const PIECE = 2, PATIENCE = 90_000;

export interface VideoOptions extends Pick<RepairOptions, 'signal' | 'onStatus' | 'painter'> {
  mode: Mode;
  /** The stretch to do, in seconds. All of it unless given. */
  from?: number;
  to?: number;
  /** `done` is a share from 0 to 1. `left` is a guess in milliseconds, or null while it is too early to tell. */
  onProgress?: (done: number, left: number | null) => void;
  onFallback?: (why: AiUnavailable) => void;
}

/** Removes the marks from a video and returns the finished file. Carries on from whatever `parts` already holds. */
export async function processVideo(video: OpenedVideo, masks: MaskSource, parts: PartShelf, opts: VideoOptions): Promise<Blob> {
  const { width, height, track } = video, { signal, onProgress } = opts;
  const from = opts.from ?? 0, to = Math.min(opts.to ?? Infinity, video.duration);
  const repairing: PatchOptions = { mode: opts.mode, signal, onStatus: opts.onStatus, painter: opts.painter, onFallback: (why) => opts.onFallback?.(why) };
  const began = performance.now(), start = Math.max(from, parts.reached), length = Math.max(1e-6, to - from);
  const report = (time: number) => {
    const elapsed = performance.now() - began, did = time - start;
    onProgress?.(Math.min(1, Math.max(0, (time - from) / length)), elapsed > 3000 && did > 0 ? elapsed / did * Math.max(0, to - time) : null);
  };

  const canvas = new OffscreenCanvas(width, height), g = canvas.getContext('2d', { alpha: false })!;
  const thumb = new OffscreenCanvas(THUMB.width, THUMB.height).getContext('2d', { willReadFrequently: true })!;
  let mask: Mask | null = null, patches: Patch[] = [], before: Float32Array | null = null, piece: Piece | null = null;
  try {
    report(start);
    if (start < to) for await (const sample of new VideoSampleSink(track).samples(Math.max(start, await track.getFirstTimestamp()), to)) {
      try {
        signal?.throwIfAborted();
        // The first frame can begin before the stretch. Frames that were finished earlier are skipped.
        if (sample.timestamp <= parts.reached + 1e-6 || sample.timestamp + sample.duration <= from) continue;
        sample.draw(g, 0, 0, width, height);

        thumb.drawImage(canvas, 0, 0, THUMB.width, THUMB.height);
        const grey = greyOf(thumb.getImageData(0, 0, THUMB.width, THUMB.height).data), newScene = !!before && isCut(before, grey);
        before = grey;

        const wanted = await masks.maskAt({ start: sample.timestamp, end: sample.timestamp + sample.duration }, () => g.getImageData(0, 0, width, height));
        if (wanted !== mask) {
          mask = wanted;
          // A mark that was already there keeps its repair, so it doesn't jump when another one comes or goes.
          patches = splitMask(wanted).map((mark) => patches.find((p) => p.goesOnIn(wanted, mark)) ?? new Patch(video, wanted, mark, repairing));
        }
        for (const patch of patches) await mend(g, patch, newScene);

        piece ??= new Piece(video);
        await piece.add(canvas, Math.max(sample.timestamp, from), sample.duration);
        if (piece.long) { await parts.add(await piece.finish()); piece = null; }
        report(sample.timestamp + sample.duration);
      } finally { sample.close(); }
    }
    if (piece) { await parts.add(await piece.finish()); piece = null; }
    signal?.throwIfAborted();
    return await join(video, parts, from, opts.to === undefined ? Infinity : to, signal);
  } catch (error) {
    // Stopped by the person: keep what is ready, so that nothing has to be done twice.
    if (signal?.aborted && piece?.started) { await parts.add(await piece.finish()); piece = null; }
    throw error;
  } finally {
    await piece?.drop();
    canvas.width = canvas.height = 0;
  }
}

/** Repairs one marked spot on the frame. Only the area around it is read, which is much quicker than the whole frame. */
async function mend(g: OffscreenCanvasRenderingContext2D, patch: Patch, newScene: boolean) {
  const { area, mark } = patch, image = g.getImageData(area.x, area.y, area.width, area.height);
  await patch.apply(image as Pixels, newScene);
  g.putImageData(image, area.x, area.y, mark.x - area.x, mark.y - area.y, mark.width, mark.height);
}

/** A stretch of finished video that can be played from its first frame, so pieces can be made in separate sittings. */
class Piece {
  private readonly packets: Part['packets'] = [];
  private readonly chunks: Uint8Array[] = [];
  private config: VideoDecoderConfig | undefined;
  private readonly source: VideoSampleSource;
  private readonly output: Output;
  private readonly opened = performance.now();
  started: Promise<void> | undefined;
  private first = 0;
  private last = 0;

  constructor({ codec, bitrate }: OpenedVideo) {
    this.source = new VideoSampleSource({
      codec, bitrate,
      onEncodedPacket: ({ data, type, timestamp, duration }, meta) => {
        this.packets.push({ key: type === 'key', timestamp: timestamp + this.first, duration, size: data.byteLength });
        this.chunks.push(data.slice());
        this.config ??= meta?.decoderConfig;
      },
    });
    // Only the encoder is wanted here. The file it would write is thrown away.
    this.output = new Output({ format: new MkvOutputFormat(), target: new NullTarget() });
    this.output.addVideoTrack(this.source);
  }

  get long() { return this.last - this.first >= PIECE || performance.now() - this.opened > PATIENCE; }

  async add(canvas: OffscreenCanvas, timestamp: number, duration: number) {
    if (!this.started) { this.first = timestamp; this.started = this.output.start(); }
    await this.started;
    this.last = timestamp + duration;
    const sample = new VideoSample(canvas, { timestamp: timestamp - this.first, duration });
    try { await this.source.add(sample); } finally { sample.close(); }
  }

  async finish(): Promise<Part> {
    await this.output.finalize();
    const data = new Uint8Array(this.chunks.reduce((sum, c) => sum + c.length, 0));
    let at = 0;
    for (const chunk of this.chunks) { data.set(chunk, at); at += chunk.length; }
    return { packets: this.packets, data: data.buffer, config: this.config! };
  }

  drop() { return this.output.cancel().catch(() => {}); }
}
