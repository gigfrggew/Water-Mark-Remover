import { BlobSource, getFirstEncodableVideoCodec, Input, MATROSKA, MP4, QTFF, VideoSampleSink, WEBM, type InputAudioTrack, type InputVideoTrack, type VideoCodec } from 'mediabunny';
import { newCanvas } from '../image/open';
import { soundFits } from './mux';

export type VideoFailure = 'no-tools' | 'damaged' | 'no-picture' | 'unsupported' | 'too-long' | 'too-large';
export class VideoError extends Error {
  override name = 'VideoError';
  constructor(readonly reason: VideoFailure, options?: ErrorOptions) { super(reason, options); }
}

/** The longest video accepted, in seconds. Phones may close a page that works for longer. */
export const longest = () => (matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches ? 30 : 120);

/** When a frame is shown, in seconds. */
export interface Span { start: number; end: number }

export interface OpenedVideo {
  file: File;
  name: string;
  /** As seen on screen: upright, with square pixels. */
  width: number;
  height: number;
  /** When the last frame ends, in seconds. */
  duration: number;
  track: InputVideoTrack;
  sound: InputAudioTrack | null;
  container: 'mp4' | 'webm';
  codec: VideoCodec;
  bitrate: number;
  /** What the saved file can't carry over. */
  losses: ('sound' | 'hdr')[];
  /** Shows the frame at a time. This canvas is drawn on again by `showFrame`. */
  frame: HTMLCanvasElement;
  first: Span;
  /** About how many frames there are each second. */
  rate: number;
  close(): void;
}

/** Whether this browser has the tools for video at all. */
export const canDoVideo = () => typeof VideoDecoder === 'function' && typeof VideoEncoder === 'function';

export async function openVideo(file: File): Promise<OpenedVideo> {
  if (!canDoVideo()) throw new VideoError('no-tools');
  const input = new Input({ formats: [MP4, QTFF, WEBM, MATROSKA], source: new BlobSource(file) });
  try {
    const track = await input.getPrimaryVideoTrack().catch((cause) => { throw new VideoError('damaged', { cause }); });
    if (!track) throw new VideoError('no-picture');
    if (!await track.getCodec() || !await track.canDecode()) throw new VideoError('unsupported');
    const [width, height, duration, stats] = await Promise.all([track.getDisplayWidth(), track.getDisplayHeight(), track.computeDuration(), track.computePacketStats(200)]);
    // A little slack: a "30 second" clip is often a few frames longer.
    if (duration > longest() + 1) throw new VideoError('too-long');

    const format = await input.getFormat(), container = format === WEBM || format === MATROSKA ? 'webm' : 'mp4';
    // Encoding again always costs a little, so allow clearly more than the original used. Small videos need more for each pixel.
    const bitrate = Math.round(Math.max(500_000, stats.averageBitrate * 1.5, width * height * Math.min(60, stats.averagePacketRate || 30) * 0.1));
    const codec = await getFirstEncodableVideoCodec(container === 'webm' ? ['vp9', 'vp8', 'av1'] : ['avc', 'hevc', 'vp9', 'av1'], { width, height, bitrate });
    if (!codec) throw new VideoError('too-large');

    const sound = await input.getPrimaryAudioTrack(), losses: OpenedVideo['losses'] = [];
    const keepsSound = !!sound && await soundFits(sound, container);
    if (sound && !keepsSound) losses.push('sound');
    if (await track.hasHighDynamicRange()) losses.push('hdr');

    const opened: OpenedVideo = {
      file, name: file.name, width, height, duration, track, sound: keepsSound ? sound : null, container, codec, bitrate, losses, rate: stats.averagePacketRate || 30,
      frame: newCanvas(width, height), first: { start: 0, end: 0 },
      close: () => { input.dispose(); opened.frame.width = opened.frame.height = 0; },
    };
    const first = await showFrame(opened, 0);
    if (!first) throw new VideoError('damaged');
    opened.first = first;
    return opened;
  } catch (error) {
    input.dispose();
    throw error instanceof Error && ['VideoError', 'OpenError'].includes(error.name) ? error : new VideoError('damaged', { cause: error });
  }
}

/** Draws the frame shown at `time` on the video's canvas, and says when it is shown. Null when there is none. */
export async function showFrame({ track, frame, width, height }: OpenedVideo, time: number, wanted = () => true): Promise<Span | null> {
  const sink = new VideoSampleSink(track);
  const sample = await sink.getSample(time) ?? await sink.getSample(await track.getFirstTimestamp());
  if (!sample) return null;
  if (wanted()) sample.draw(frame.getContext('2d')!, 0, 0, width, height);
  const span = { start: sample.timestamp, end: sample.timestamp + sample.duration };
  sample.close();
  return span;
}
