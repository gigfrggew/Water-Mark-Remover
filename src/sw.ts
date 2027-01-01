// The service worker. It keeps a copy of the app's own files and answers with them, so the app opens without internet.
// The build puts the list of files in front of this code as `self.APP` (see vite.config.ts).
// The AI is kept separately, by src/models/store.ts. Here it only matters that its library can be loaded offline.

interface Waits extends Event { waitUntil(work: Promise<unknown>): void }
interface Asks extends Waits { request: Request; respondWith(answer: Promise<Response>): void }
const worker = self as unknown as {
  APP: { version: string; files: string[] };
  registration: { scope: string };
  clients: { claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', run: (e: Waits) => void): void;
  addEventListener(type: 'fetch', run: (e: Asks) => void): void;
  addEventListener(type: 'message', run: (e: MessageEvent) => void): void;
};

const PREFIX = 'app-', MINE = PREFIX + worker.APP.version, home = new URL(worker.registration.scope).pathname;

// All or nothing: if one file is missing, the browser drops this version and tries again later.
worker.addEventListener('install', (e) => e.waitUntil(
  caches.open(MINE).then((shelf) => shelf.addAll(worker.APP.files.map((file) => new Request(file, { cache: 'reload' })))),
));

worker.addEventListener('activate', (e) => e.waitUntil((async () => {
  // Another tab may still be showing the version before this one, so its files stay for now.
  const older = (await caches.keys()).filter((name) => name.startsWith(PREFIX) && name !== MINE);
  await Promise.all(older.slice(0, -1).map((name) => caches.delete(name)));
  await worker.clients.claim();
})()));

// A new version waits until the person agrees, or until every tab is closed.
worker.addEventListener('message', (e) => { if (e.data === 'update') void worker.skipWaiting(); });

worker.addEventListener('fetch', (e) => {
  const { request } = e, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  if (request.mode === 'navigate') {
    if (url.pathname === home || url.pathname === `${home}index.html`) e.respondWith(stored(home, request));
    return;
  }
  // The store looks after the AI's list and parts itself.
  if (url.pathname.startsWith(`${home}ai/`) && !url.pathname.endsWith('.mjs')) return;
  e.respondWith(stored(request, request));
});

async function stored(wanted: Request | string, request: Request): Promise<Response> {
  const any = { ignoreVary: true };
  return await (await caches.open(MINE)).match(wanted, any) ?? await caches.match(wanted, any) ?? fetch(request);
}
