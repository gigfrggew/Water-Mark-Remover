// Downloads the AI's files once and keeps them on the device. Each file comes in parts, and every part is
// checked before it is kept, so a broken download is never used and an interrupted one carries on.

export interface Part { file: string; size: number; sha256: string }
export interface StoredFile { gzip: boolean; parts: Part[] }
export interface Manifest { version: string; library: Part; engine: StoredFile; model: StoredFile }

export class DownloadFailed extends Error {
  override name = 'DownloadFailed';
}
/** Thrown when the files arrived but the device would not keep them. */
export class CannotKeep extends Error {
  override name = 'CannotKeep';
  constructor(readonly reason: 'full' | 'blocked', options?: ErrorOptions) { super(reason, options); }
}

/** Named anew when the AI's files stop fitting older versions of the app. Those then keep using the files they already have. */
const SHELF = 'ai', LIST = 'files-2.json';

/** The browser's file storage, or null where it is switched off, as in some private windows. */
const openShelf = (): Promise<Cache | null> => Promise.resolve().then(() => caches.open(SHELF)).catch(() => null);

export const sizeOf = (...files: StoredFile[]) => files.reduce((sum, f) => sum + f.parts.reduce((s, p) => s + p.size, 0), 0);
/** The library in the same shape as the other files. */
export const libraryOf = ({ library }: Manifest): StoredFile => ({ gzip: false, parts: [library] });
const filesOf = (m: Manifest) => [libraryOf(m), m.engine, m.model];
const partsOf = (m: Manifest) => filesOf(m).flatMap((f) => f.parts);

/** The list of files to use: the newest one, or the kept one when offline. */
export async function loadManifest(base: string): Promise<Manifest> {
  const url = base + LIST;
  try {
    const answer = await fetch(url, { cache: 'no-cache' });
    if (!answer.ok) throw new Error(`${answer.status}`);
    return await answer.json() as Manifest;
  } catch (error) {
    const kept = await (await openShelf())?.match(url);
    if (kept) return kept.json() as Promise<Manifest>;
    throw new DownloadFailed('The list of files could not be downloaded.', { cause: error });
  }
}

/** Call this once every file has arrived. Until then the list and files of the version before it stay, and still work offline. */
export async function keepManifest(base: string, manifest: Manifest): Promise<void> {
  const shelf = await openShelf(), named = new Set([base + LIST, ...partsOf(manifest).map((p) => base + p.file)]);
  if (!shelf) return;
  for (const kept of await shelf.keys()) if (!named.has(kept.url)) await shelf.delete(kept.url);
  await shelf.put(base + LIST, new Response(JSON.stringify(manifest))).catch(() => {});
}

/** Returns one whole file, downloading only the parts not already kept. `onBytes` is told about each new stretch. */
export async function loadFile(base: string, file: StoredFile, onBytes: (count: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  const shelf = await openShelf(), whole = new Uint8Array(sizeOf(file));
  let at = 0;
  for (const part of file.parts) {
    const kept = await shelf?.match(base + part.file);
    if (kept) {
      whole.set(new Uint8Array(await kept.arrayBuffer()), at);
      onBytes(part.size);
    } else {
      const data = await download(base, part, onBytes);
      whole.set(data, at);
      // A full disk only means downloading again next time.
      await shelf?.put(base + part.file, answerWith(part, data)).catch(() => {});
    }
    at += part.size;
  }
  return file.gzip ? unpack(whole) : whole;
}

/** Downloads whatever is missing, so the AI works offline later. `onShare` is told how much is there, from 0 to 1. */
export async function saveForOffline(base: string, onShare: (share: number) => void, signal?: AbortSignal): Promise<void> {
  const shelf = await openShelf();
  if (!shelf) throw new CannotKeep('blocked');
  const manifest = await loadManifest(base), total = sizeOf(...filesOf(manifest));
  let got = 0;
  const count = (bytes: number) => { got += bytes; onShare(got / total); };
  for (const part of partsOf(manifest)) {
    signal?.throwIfAborted();
    if (await shelf.match(base + part.file)) { count(part.size); continue; }
    const data = await download(base, part, count, signal);
    await shelf.put(base + part.file, answerWith(part, data)).catch((cause) => { throw new CannotKeep('full', { cause }); });
  }
  await keepManifest(base, manifest);
  if (!await isStored(base)) throw new CannotKeep('full');
}

/** The library is later loaded as code. Browsers refuse that without these two headers. */
const answerWith = ({ file }: Part, data: Uint8Array<ArrayBuffer>) => new Response(data, { headers: {
  'Content-Type': file.endsWith('.mjs') ? 'text/javascript' : 'application/octet-stream',
  'Cross-Origin-Embedder-Policy': 'require-corp',
} });

async function download(base: string, { file, size, sha256: expected }: Part, onBytes: (count: number) => void, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  try {
    const answer = await fetch(base + file, { signal });
    if (!answer.ok || !answer.body) throw new Error(`${answer.status}`);
    const data = new Uint8Array(size), reader = answer.body.getReader();
    let at = 0;
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      if (at + next.value.length > size) throw new Error('longer than expected');
      data.set(next.value, at);
      at += next.value.length;
      onBytes(next.value.length);
    }
    if (at !== size) throw new Error('cut off');
    if (await sha256(data) !== expected) throw new Error('damaged');
    return data;
  } catch (error) {
    signal?.throwIfAborted();
    throw new DownloadFailed(`${file} could not be downloaded.`, { cause: error });
  }
}

const sha256 = async (data: Uint8Array<ArrayBuffer>) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (b) => b.toString(16).padStart(2, '0')).join('');

const unpack = async (data: Uint8Array<ArrayBuffer>) =>
  new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());

/** Whether everything is on this device already, so using the AI downloads nothing. */
export async function isStored(base: string): Promise<boolean> {
  try {
    const shelf = await openShelf(), list = await shelf?.match(base + LIST);
    if (!shelf || !list) return false;
    for (const { file } of partsOf(await list.json() as Manifest)) if (!await shelf.match(base + file)) return false;
    return true;
  } catch {
    return false;
  }
}
