import { detectCapabilities } from '../device/capabilities';
import { isStored, saveForOffline } from '../models/store';
import type { Painter } from './best-fill';
import type { FromWorker, ToWorker } from './lama-worker';
import { AiUnavailable } from './repair';

/** Where the AI's files are served from. */
const base = () => new URL('ai/', document.baseURI).href;
/** The AI holds a lot of memory. When it has been idle this long, it is closed. */
const IDLE = 120_000;

type Listener = NonNullable<Parameters<Painter>[3]['onStatus']>;
let worker: Worker | null = null, idle: ReturnType<typeof setTimeout> | undefined;
/** Set from when the AI starts to open until it is closed. */
interface Opened { ready: Promise<void>; isReady: boolean; stop: AbortController; heard?: Listener; last?: Parameters<Listener>[0] }
let opened: Opened | null = null;

/** What the first use downloads, in MB. `npm run build` prints the real figure. */
export const AI_MEGABYTES = 41;

export const aiIsStored = () => isStored(base());
/** Downloads the AI without opening it. */
export const saveAiForOffline = (onShare: (share: number) => void, signal: AbortSignal) => saveForOffline(base(), onShare, signal);

function close() {
  clearTimeout(idle);
  worker?.terminate();
  worker = null;
  opened = null;
}

function open(): Opened {
  const stop = new AbortController(), it: Opened = { stop, isReady: false, ready: Promise.resolve() };
  it.ready = (async () => {
    const { ai } = await detectCapabilities();
    if (ai === 'none') throw new AiUnavailable('device');
    stop.signal.throwIfAborted();
    worker = new Worker(new URL('./lama-worker.ts', import.meta.url), { type: 'module' });
    await ask({ base: base(), gpu: ai === 'gpu' }, [], (m) => 'ready' in m || undefined, stop.signal, (status) => { it.last = status; it.heard?.(status); });
    it.isReady = true;
  })();
  it.ready.catch(() => { if (opened === it) opened = null; });
  return it;
}

/** Opens the AI before it is needed, so that the repair can begin at once. Whoever asks makes sure that nothing has to be downloaded. */
export function openEarly() {
  if (opened) return;
  const it = opened = open();
  // When this goes wrong, the repair tries again and says why.
  it.ready.then(() => { if (opened === it && !it.heard) rest(); }, () => {});
}
const rest = () => { clearTimeout(idle); idle = setTimeout(close, IDLE); };

/** Has the on-device AI paint one tile. Opens the AI first when needed. Cancelling closes it at once. */
export const paint: Painter = async (image, hole, { width, height }, { signal, onStatus }) => {
  signal?.throwIfAborted();
  clearTimeout(idle);
  const it = opened ??= open(), cancel = () => it.stop.abort(signal!.reason);
  it.heard = onStatus ?? (() => {});
  signal?.addEventListener('abort', cancel);
  try {
    if (it.last && !it.isReady) onStatus?.(it.last);
    await it.ready;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
  const painted = await ask({ image, hole, width, height }, [image.buffer, hole.buffer], (m) => ('painted' in m ? m.painted : undefined), signal, onStatus);
  it.heard = undefined;
  rest();
  return painted;
};

/** Sends one message and waits for the answer that `pick` recognises. */
function ask<T>(message: ToWorker, transfer: Transferable[], pick: (m: FromWorker) => T | undefined, signal?: AbortSignal, onStatus?: Parameters<Painter>[3]['onStatus']): Promise<T> {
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
