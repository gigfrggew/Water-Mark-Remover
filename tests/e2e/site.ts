import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { png } from '../fixtures/files';

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const HEADERS = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };

/** A stand-in for the AI that paints every hole green. */
function pretendAi() {
  const code = Buffer.from(`
    export const env = { wasm: {} };
    export class Tensor { constructor(type, data) { this.data = data; } async getData() { return this.data; } dispose() {} }
    export const InferenceSession = { async create() { return { async release() {}, async run({ image, mask }) {
      const n = mask.data.length;
      return { output: new Tensor('float32', image.data.map((v, i) => mask.data[i % n] ? (Math.floor(i / n) === 1 ? 250 : 0) : v * 255)) };
    } }; } };`);
  const engine = gzipSync('engine'), model = [Buffer.alloc(3000, 1), Buffer.alloc(3000, 2)];
  const part = (file: string, body: Buffer) => ({ file, size: body.length, sha256: createHash('sha256').update(body).digest('hex') });
  const list = { version: 't', library: part('ort.mjs', code), engine: { gzip: true, parts: [part('engine.bin', engine)] }, model: { gzip: false, parts: model.map((m, i) => part(`model-${i}.bin`, m)) } };
  return { '/ai/files-2.json': Buffer.from(JSON.stringify(list)), '/ai/ort.mjs': code, '/ai/engine.bin': engine, '/ai/model-0.bin': model[0], '/ai/model-1.bin': model[1] } as Record<string, Buffer>;
}

/** The built app on a server of its own. Stopping it is a real loss of connection, for the service worker too. */
export async function openSite({ realAi = false } = {}) {
  const swapped = new Map<string, Buffer | null>(), asked: string[] = [];
  if (!realAi) for (const [path, body] of Object.entries(pretendAi())) swapped.set(path, body);
  const server = createServer((request, response) => {
    const path = request.url!.split('?')[0].replace(/\/$/, '/index.html'), file = `dist${path}`;
    asked.push(path);
    const body = swapped.has(path) ? swapped.get(path) : statSync(file, { throwIfNoEntry: false })?.isFile() ? readFileSync(file) : null;
    if (!body) return void response.writeHead(404, HEADERS).end();
    response.writeHead(200, { ...HEADERS, 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' }).end(body);
  });
  const listen = (port: number) => new Promise<void>((done) => server.listen(port, '127.0.0.1', done));
  await listen(0);
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://localhost:${port}/`, asked,
    /** Serves something else at an address, or nothing when `body` is null. */
    swap: (path: string, body: Buffer | string | null) => { const before = swapped.get(path); swapped.set(path, body === null ? null : Buffer.from(body)); return () => { before ? swapped.set(path, before) : swapped.delete(path); }; },
    /** What a new release looks like: a changed page, and a service worker that no longer lists one of the old files. */
    release() {
      swapped.set('/index.html', Buffer.from(readFileSync('dist/index.html', 'utf8').replace('<title>Watermark Remover', '<title>Watermark Remover 2')));
      swapped.set('/sw.js', Buffer.from(readFileSync('dist/sw.js', 'utf8').replace(/"version":"\w+"/, '"version":"next"').replace(/"assets\/lama-worker[^"]*",/, '')));
    },
    stop: () => new Promise<void>((done) => { server.close(() => done()); server.closeAllConnections(); }),
    start: () => listen(port),
  };
}

/** A picture with too much going on for Fast mode to be chosen by itself. */
export const busyPicture = { name: 'busy.png', mimeType: 'image/png', buffer: png(320, 200, (x, y) => [(x * 37 + y * 91) % 200, (x * y) % 200, (x * 13) % 200, 255]) };
