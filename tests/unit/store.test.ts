import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { beforeEach, expect, test } from 'vitest';
import { keepManifest, loadFile, loadManifest, isStored, saveForOffline, CannotKeep, DownloadFailed, type Manifest } from '../../src/models/store';

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const BASE = 'https://app.test/ai/';
const model = Uint8Array.from({ length: 5000 }, (_, i) => (i * 7) % 251), packed = new Uint8Array(gzipSync(model));
const cut = (name: string, b: Uint8Array, size: number) => Array.from({ length: Math.ceil(b.length / size) }, (_, i) => {
  const data = b.slice(i * size, (i + 1) * size);
  served.set(`${name}-${i}.bin`, data);
  return { file: `${name}-${i}.bin`, size: data.length, sha256: sha(data) };
});
let served = new Map<string, Uint8Array>(), asked: string[] = [], online = true, files: Manifest;

/** A small stand-in for the browser's file storage. */
class Shelf {
  kept = new Map<string, Response>();
  async match(url: string) { return this.kept.get(url)?.clone(); }
  async put(url: string, r: Response) { this.kept.set(url, r); }
  async delete(url: string) { return this.kept.delete(url); }
  async keys() { return [...this.kept.keys()].map((url) => ({ url })); }
}

beforeEach(() => {
  served = new Map(); asked = []; online = true;
  const shelf = new Shelf();
  files = { version: 'v1', library: cut('ort.mjs', Uint8Array.from([1, 2, 3]), 9)[0], model: { gzip: false, parts: cut('model', model, 2000) }, engine: { gzip: true, parts: cut('engine', packed, 100) } };
  Object.assign(globalThis, {
    caches: { open: async () => shelf },
    fetch: async (url: string) => {
      const name = url.replace(BASE, '');
      asked.push(name);
      if (!online) throw new TypeError('Failed to fetch');
      if (name === 'files-2.json') return new Response(JSON.stringify(files));
      const data = served.get(name);
      return data ? new Response(data as BodyInit) : new Response('no', { status: 404 });
    },
  });
});

test('puts the parts back together and reports progress up to the full size', async () => {
  const seen: number[] = [];
  expect(await loadFile(BASE, files.model, (n) => seen.push(n))).toEqual(model);
  expect(seen.reduce((a, b) => a + b, 0)).toBe(5000);
});
test('unpacks a compressed file', async () => {
  expect(await loadFile(BASE, files.engine, () => {})).toEqual(model);
});
test('the second time nothing is downloaded, even offline', async () => {
  await saveForOffline(BASE, () => {});
  online = false; asked = [];
  expect((await loadManifest(BASE)).version).toBe('v1');
  expect(await loadFile(BASE, files.model, () => {})).toEqual(model);
  expect(asked).toEqual(['files-2.json']);
});
test('a damaged part is refused and never kept', async () => {
  const good = served.get('model-1.bin')!;
  served.set('model-1.bin', good.map((v) => v ^ 1));
  await expect(loadFile(BASE, files.model, () => {})).rejects.toThrow(DownloadFailed);
  served.set('model-1.bin', good);
  expect(await loadFile(BASE, files.model, () => {})).toEqual(model);
});
test('an interrupted download carries on from the parts it has', async () => {
  const last = served.get('model-2.bin')!;
  served.delete('model-2.bin');
  await expect(loadFile(BASE, files.model, () => {})).rejects.toThrow(DownloadFailed);
  served.set('model-2.bin', last); asked = [];
  await loadFile(BASE, files.model, () => {});
  expect(asked).toEqual(['model-2.bin']);
});
test('knows whether everything is already stored', async () => {
  expect(await isStored(BASE)).toBe(false);
  await keepManifest(BASE, await loadManifest(BASE));
  await loadFile(BASE, files.model, () => {});
  expect(await isStored(BASE)).toBe(false);
  await loadFile(BASE, files.engine, () => {});
  expect(await isStored(BASE)).toBe(false); // the library is missing
  await saveForOffline(BASE, () => {});
  expect(await isStored(BASE)).toBe(true);
});
test('the older version stays until every part of the new one has arrived', async () => {
  await saveForOffline(BASE, () => {});
  const before = files;
  files = { ...files, version: 'v2', model: { gzip: false, parts: cut('newer', model, 3000) } };
  const last = served.get('newer-1.bin')!;
  served.delete('newer-1.bin');
  await expect(saveForOffline(BASE, () => {})).rejects.toThrow(DownloadFailed);
  online = false;
  expect((await loadManifest(BASE)).version).toBe('v1');
  expect(await loadFile(BASE, before.model, () => {})).toEqual(model);
  online = true;
  served.set('newer-1.bin', last);
  await saveForOffline(BASE, () => {});
  const shelf = await caches.open('ai') as unknown as Shelf;
  expect([...shelf.kept.keys()].some((k) => k.includes('model-'))).toBe(false);
  expect(await isStored(BASE)).toBe(true);
});
test('saving for offline reports the whole download and skips what is there', async () => {
  const seen: number[] = [];
  await saveForOffline(BASE, (share) => seen.push(share));
  expect(seen.at(-1)).toBe(1);
  asked = [];
  await saveForOffline(BASE, () => {});
  expect(asked).toEqual(['files-2.json']);
});
test('the library is kept in a form browsers accept as code', async () => {
  await saveForOffline(BASE, () => {});
  const { headers } = (await (await caches.open('ai')).match(`${BASE}ort.mjs-0.bin`))!;
  expect(headers.get('Cross-Origin-Embedder-Policy')).toBe('require-corp');
});
test('a full device is told apart from a broken download', async () => {
  const shelf = await caches.open('ai');
  shelf.put = async () => { throw new DOMException('full', 'QuotaExceededError'); };
  await expect(saveForOffline(BASE, () => {})).rejects.toMatchObject({ name: 'CannotKeep', reason: 'full' });
  Object.assign(globalThis, { caches: { open: async () => { throw new Error('denied'); } } });
  await expect(saveForOffline(BASE, () => {})).rejects.toThrow(CannotKeep);
});
test('saving for offline can be cancelled', async () => {
  const stop = new AbortController();
  await expect(saveForOffline(BASE, () => stop.abort(), stop.signal)).rejects.toMatchObject({ name: 'AbortError' });
});
test('works without file storage, as in private windows', async () => {
  Object.assign(globalThis, { caches: { open: async () => { throw new Error('denied'); } } });
  expect(await loadFile(BASE, files.model, () => {})).toEqual(model);
  expect(await isStored(BASE)).toBe(false);
});
