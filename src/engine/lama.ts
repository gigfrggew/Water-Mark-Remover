import { detectCapabilities } from '../device/capabilities';
import { isStored, saveForOffline } from '../models/store';
import type { Painter } from './best-fill';
import type { FromWorker, ToWorker } from './lama-worker';
import { AiUnavailable } from './repair';

/** Where the AI's files are served from. */
const base = () => new URL('ai/', document.baseURI).href;
/** The AI holds a lot of memory. When it has been idle this long, it is closed. */
const IDLE = 120_000;

let worker: Worker | null = null, idle: ReturnType<typeof setTimeout> | undefined;

/** What the first use downloads, in MB. `npm run build` prints the real figure. */
export const AI_MEGABYTES = 41;

export const aiIsStored = () => isStored(base());
/** Downloads the AI without opening it. */
export const saveAiForOffline = (onShare: (share: number) => void, signal: AbortSignal) => saveForOffline(base(), onShare, signal);

function close() {
  clearTimeout(idle);
  worker?.terminate();
  worker = null;
}

/** Has the on-device AI paint one tile. Opens the AI first when needed. Cancelling closes it at once. */
export const paint: Painter = async (image, hole, { signal, onStatus }) => {
  clearTimeout(idle);
  if (!worker) {
    const { ai } = await detectCapabilities();
    if (ai === 'none') throw new AiUnavailable('device');
    signal?.throwIfAborted();
    worker = new Worker(new URL('./lama-worker.ts', import.meta.url), { type: 'module' });
    await ask({ base: base(), gpu: ai === 'gpu' }, [], (m) => 'ready' in m || undefined, signal, onStatus);
  }
  const painted = await ask({ image, hole }, [image.buffer, hole.buffer], (m) => ('painted' in m ? m.painted : undefined), signal, onStatus);
  idle = setTimeout(close, IDLE);
  return painted;
};

/** Sends one message and waits for the answer that `pick` recognises. */
function ask<T>(message: ToWorker, transfer: Transferable[], pick: (m: FromWorker) => T | undefined, signal?: AbortSignal, onStatus?: Parameters<Painter>[2]['onStatus']): Promise<T> {
  const asked = worker!;
  return new Promise<T>((resolve, reject) => {
    const stop = (error: unknown) => { finish(); close(); reject(error); };
    const cancel = () => stop(signal!.reason);
    const finish = () => { signal?.removeEventListener('abort', cancel); asked.onmessage = asked.onerror = null; };
    asked.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      if ('status' in data) return onStatus?.(data.status);
      if ('failed' in data) return stop(new AiUnavailable(data.failed, { cause: data.detail }));
      const answer = pick(data);
      if (answer !== undefined) { finish(); resolve(answer); }
    };
    asked.onerror = (e) => stop(new AiUnavailable('device', { cause: e.message }));
    signal?.addEventListener('abort', cancel);
    if (signal?.aborted) cancel(); else asked.postMessage(message, transfer);
  });
}
