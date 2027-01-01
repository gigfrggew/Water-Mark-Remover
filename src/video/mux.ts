import {
  BufferTarget, EncodedAudioPacketSource, EncodedPacket, EncodedPacketSink, EncodedVideoPacketSource, Mp4OutputFormat, Output, StreamTarget, WebMOutputFormat,
  type InputAudioTrack, type StreamTargetChunk, type Target,
} from 'mediabunny';
import type { OpenedVideo } from './open';
import type { PartShelf } from './parts';

const formatOf = (container: OpenedVideo['container'], inMemory: boolean) =>
  container === 'webm' ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: inMemory ? 'in-memory' : false });

/** Whether the sound can be copied as it is. */
export async function soundFits(sound: InputAudioTrack, container: OpenedVideo['container']): Promise<boolean> {
  const codec = await sound.getCodec();
  return !!codec && formatOf(container, false).getSupportedAudioCodecs().includes(codec) && !!await sound.getDecoderConfig();
}

/** The stored pieces were made by another version of the encoder, so they can't be one video with the new ones. */
export class PiecesDiffer extends Error { override name = 'PiecesDiffer'; }
const describe = ({ codec, description }: VideoDecoderConfig) => `${codec} ${description ? new Uint8Array(ArrayBuffer.isView(description) ? description.buffer.slice(description.byteOffset, description.byteOffset + description.byteLength) : description as ArrayBuffer) : ''}`;

/** Puts the finished pieces and the original sound together into one file. `from` and `to` are times in the original. */
export async function join(video: OpenedVideo, parts: PartShelf, from: number, to: number, signal?: AbortSignal): Promise<Blob> {
  const type = video.container === 'webm' ? 'video/webm' : 'video/mp4', file = await openFile(type);
  const output = new Output({ format: formatOf(video.container, !file), target: file?.target ?? new BufferTarget() as Target });
  const picture = new EncodedVideoPacketSource(video.codec);
  output.addVideoTrack(picture);
  const sound = video.sound && await soundBetween(video.sound, from, to), voice = sound && new EncodedAudioPacketSource((await video.sound!.getCodec())!);
  if (voice) output.addAudioTrack(voice);
  await output.start();
  try {
    let described = '';
    for await (const part of parts.all()) {
      signal?.throwIfAborted();
      const config = describe(part.config);
      if (described && config !== described) throw new PiecesDiffer();
      let at = 0;
      for (const { key, timestamp, duration, size } of part.packets) {
        await sound?.upTo(timestamp, voice!);
        const packet = new EncodedPacket(new Uint8Array(part.data, at, size), key ? 'key' : 'delta', Math.max(0, timestamp - from), duration);
        await picture.add(packet, described ? undefined : { decoderConfig: part.config });
        described = config;
        at += size;
      }
    }
    await sound?.upTo(Infinity, voice!);
    await output.finalize();
  } catch (error) {
    await output.cancel().catch(() => {});
    throw error;
  }
  return file ? file.read() : new Blob([(output.target as BufferTarget).buffer!], { type });
}

/** Hands over the original sound packets a stretch at a time, so that picture and sound stay side by side in the file. */
async function soundBetween(track: InputAudioTrack, from: number, to: number) {
  const packets = new EncodedPacketSink(track).packets(), decoderConfig = (await track.getDecoderConfig())!;
  let waiting = await packets.next(), first = true;
  return {
    async upTo(time: number, voice: EncodedAudioPacketSource) {
      for (; !waiting.done && waiting.value.timestamp <= time; waiting = await packets.next()) {
        const packet = waiting.value;
        if (packet.timestamp < from - 1e-6) continue; // Before the start, or silence that encoders put in front.
        if (packet.timestamp >= to) return;
        await voice.add(packet.clone({ timestamp: Math.max(0, packet.timestamp - from) }), first ? { decoderConfig } : undefined);
        first = false;
      }
    },
  };
}

/** A file on the device to write into, so a long result never has to fit in memory. Null where the browser has none. */
async function openFile(type: string) {
  const DAY = 86_400_000, PREFIX = 'video-';
  try {
    const folder = await navigator.storage.getDirectory();
    // Results stay until they are a day old: another tab may still be showing one.
    for await (const name of (folder as unknown as { keys(): AsyncIterable<string> }).keys())
      if (name.startsWith(PREFIX) && Date.now() - parseInt(name.slice(PREFIX.length)) > DAY) await folder.removeEntry(name).catch(() => {});
    const handle = await folder.getFileHandle(`${PREFIX}${Date.now()}`, { create: true }), stream = await handle.createWritable();
    return {
      target: new StreamTarget(stream as unknown as WritableStream<StreamTargetChunk>, { chunked: true }),
      read: async () => { const file = await handle.getFile(); return file.slice(0, file.size, type); },
    };
  } catch {
    return null;
  }
}
