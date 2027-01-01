// Runs the AI away from the page, so the page never freezes.
import type * as Ort from 'onnxruntime-web';
import { keepManifest, libraryOf, loadFile, loadManifest, DownloadFailed, sizeOf } from '../models/store';
import { TILE } from './best-fill';
import type { AiStatus } from './repair';

export type ToWorker = { base: string; gpu: boolean } | { image: Float32Array; hole: Float32Array };
export type FromWorker = { status: AiStatus } | { ready: 'gpu' | 'cpu' } | { painted: Float32Array } | { failed: 'download' | 'device'; detail: string };

const page = self as unknown as { postMessage(m: FromWorker, transfer?: Transferable[]): void; onmessage: ((e: MessageEvent<ToWorker>) => void) | null };
let ort: typeof Ort, model: Uint8Array, session: Ort.InferenceSession, on: 'gpu' | 'cpu';

async function start(base: string, gpu: boolean) {
  const files = await loadManifest(base), library = libraryOf(files), total = sizeOf(library, files.engine, files.model);
  let got = 0;
  const count = (bytes: number) => { got += bytes; page.postMessage({ status: { step: 'download', done: got / total } }); };
  await loadFile(base, library, count); // Kept, so the import below works offline too.
  const engine = await loadFile(base, files.engine, count);
  model = await loadFile(base, files.model, count);
  await keepManifest(base, files);
  page.postMessage({ status: { step: 'prepare' } });
  ort = await import(/* @vite-ignore */ base + files.library.file).catch((cause) => { throw new DownloadFailed('The AI library could not be downloaded.', { cause }); });
  ort.env.wasm.wasmBinary = engine;
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
  ort.env.logLevel = 'error';
  if (gpu) {
    try { await open('gpu'); return; } catch (error) { console.warn('The graphics chip could not run the AI. Using the processor.', error); }
  }
  await open('cpu');
}

async function open(where: 'gpu' | 'cpu') {
  session = await ort.InferenceSession.create(model, {
    executionProviders: [where === 'gpu' ? 'webgpu' : 'wasm'],
    extra: { session: { disable_quant_qdq: '1' } }, // The weights are stored compressed. This unpacks them once, now.
  });
  on = where;
}

async function run(image: Float32Array, hole: Float32Array): Promise<Float32Array> {
  const answer = await session.run({
    image: new ort.Tensor('float32', image, [1, 3, TILE, TILE]),
    mask: new ort.Tensor('float32', hole, [1, 1, TILE, TILE]),
  });
  const out = await answer.output.getData() as Float32Array;
  answer.output.dispose();
  if (!believable(out, image, hole)) throw new Error('The answer does not match the picture.');
  return out;
}

/** Some graphics chips give wrong answers without an error. The AI must return the untouched parts of the picture as they were. */
function believable(out: Float32Array, image: Float32Array, hole: Float32Array): boolean {
  let off = 0, n = 0;
  for (let i = 0; i < out.length; i += 7) {
    if (!Number.isFinite(out[i])) return false;
    if (!hole[i % hole.length]) { off += Math.abs(out[i] - image[i] * 255); n++; }
  }
  return !n || off / n < 8;
}

async function paint(image: Float32Array, hole: Float32Array): Promise<Float32Array> {
  page.postMessage({ status: { step: 'paint' } });
  try {
    return await run(image, hole);
  } catch (error) {
    if (on === 'cpu') throw error;
    console.warn('The graphics chip failed. Using the processor.', error);
    page.postMessage({ status: { step: 'prepare' } });
    await session.release().catch(() => {});
    await open('cpu');
    page.postMessage({ status: { step: 'paint' } });
    return run(image, hole);
  }
}

page.onmessage = async ({ data }) => {
  try {
    if ('base' in data) {
      await start(data.base, data.gpu);
      page.postMessage({ ready: on });
    } else {
      const painted = await paint(data.image, data.hole);
      page.postMessage({ painted }, [painted.buffer]);
    }
  } catch (error) {
    page.postMessage({ failed: error instanceof DownloadFailed ? 'download' : 'device', detail: String(error) });
  }
};
