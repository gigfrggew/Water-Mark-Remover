// Downloads the AI's files once and keeps them on the device. Each file comes in parts, and every part is
// checked before it is kept, so a broken download is never used and an interrupted one carries on.

export interface StoredFile { gzip: boolean; parts: { file: string; size: number; sha256: string }[] }
export interface Manifest { version: string; library: string; engine: StoredFile; model: StoredFile }

export class DownloadFailed extends Error {
  override name = 'DownloadFailed';
}

const SHELF = 'ai', LIST = 'files.json';

/** The browser's file storage, or null where it is switched off, as in some private windows. */
const openShelf = (): Promise<Cache | null> => Promise.resolve().then(() => caches.open(SHELF)).catch(() => null);

export const sizeOf = (...files: StoredFile[]) => files.reduce((sum, f) => sum + f.parts.reduce((s, p) => s + p.size, 0), 0);

/** The list of files to use: the newest one, or the kept one when offline. Clears out parts it no longer names. */
export async function loadManifest(base: string): Promise<Manifest> {
  const shelf = await openShelf(), url = base + LIST;
  try {
    const answer = await fetch(url, { cache: 'no-cache' });
    if (!answer.ok) throw new Error(`${answer.status}`);
    const manifest = await answer.clone().json() as Manifest;
    if (shelf) {
      const named = new Set([url, ...[manifest.engine, manifest.model].flatMap((f) => f.parts.map((p) => base + p.file))]);
      for (const kept of await shelf.keys()) if (!named.has(kept.url)) await shelf.delete(kept.url);
      await shelf.put(url, answer).catch(() => {});
    }
    return manifest;
  } catch (error) {
    const kept = await shelf?.match(url);
    if (kept) return kept.json() as Promise<Manifest>;
    throw new DownloadFailed('The list of files could not be downloaded.', { cause: error });
  }
}

/** Returns one whole file, downloading only the parts not already kept. `onBytes` is told about each new stretch. */
export async function loadFile(base: string, file: StoredFile, onBytes: (count: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  const shelf = await openShelf(), whole = new Uint8Array(sizeOf(file));
  let at = 0;
  for (const part of file.parts) {
    const url = base + part.file, kept = await shelf?.match(url);
    if (kept) {
      whole.set(new Uint8Array(await kept.arrayBuffer()), at);
      onBytes(part.size);
    } else {
      const data = await download(url, part.size, onBytes);
      if (await sha256(data) !== part.sha256) throw new DownloadFailed(`${part.file} arrived damaged.`);
      whole.set(data, at);
      // A full disk only means downloading again next time.
      await shelf?.put(url, new Response(data)).catch(() => {});
    }
    at += part.size;
  }
  return file.gzip ? unpack(whole) : whole;
}

async function download(url: string, size: number, onBytes: (count: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  try {
    const answer = await fetch(url);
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
    return data;
  } catch (error) {
    throw new DownloadFailed(`${url} could not be downloaded.`, { cause: error });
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
    const { engine, model } = await list.json() as Manifest;
    for (const { file } of [...engine.parts, ...model.parts]) if (!await shelf.match(base + file)) return false;
    return true;
  } catch {
    return false;
  }
}
