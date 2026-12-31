import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { beforeEach, expect, test } from 'vitest';
import { loadFile, loadManifest, isStored, DownloadFailed, type Manifest } from '../../src/models/store';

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
  files = { version: 'v1', library: 'ort.mjs', model: { gzip: false, parts: cut('model', model, 2000) }, engine: { gzip: true, parts: cut('engine', packed, 100) } };
  Object.assign(globalThis, {
    caches: { open: async () => shelf },
    fetch: async (url: string) => {
      const name = url.replace(BASE, '');
      asked.push(name);
      if (!online) throw new TypeError('Failed to fetch');
      if (name === 'files.json') return new Response(JSON.stringify(files));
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
  await loadManifest(BASE);
  await loadFile(BASE, files.model, () => {});
  online = false; asked = [];
  expect((await loadManifest(BASE)).version).toBe('v1');
  expect(await loadFile(BASE, files.model, () => {})).toEqual(model);
  expect(asked).toEqual(['files.json']);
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
  await loadManifest(BASE);
  await loadFile(BASE, files.model, () => {});
  expect(await isStored(BASE)).toBe(false);
  await loadFile(BASE, files.engine, () => {});
  expect(await isStored(BASE)).toBe(true);
});
test('parts of an older version are cleared out', async () => {
  await loadManifest(BASE);
  await loadFile(BASE, files.model, () => {});
  files = { ...files, version: 'v2', model: { gzip: false, parts: cut('newer', model, 3000) } };
  await loadManifest(BASE);
  const shelf = await caches.open('ai') as unknown as Shelf;
  expect([...shelf.kept.keys()].some((k) => k.includes('model-'))).toBe(false);
});
test('works without file storage, as in private windows', async () => {
  Object.assign(globalThis, { caches: { open: async () => { throw new Error('denied'); } } });
  expect(await loadFile(BASE, files.model, () => {})).toEqual(model);
  expect(await isStored(BASE)).toBe(false);
});
