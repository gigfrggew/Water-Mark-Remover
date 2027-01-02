// Keeps the app's own files on the device, and notices new versions of them.

/** Browsers only allow this on secure addresses. While developing it stays off, or it would serve old code. */
export const canKeepApp = import.meta.env.PROD && isSecureContext && 'serviceWorker' in navigator;

const register = () => navigator.serviceWorker.register(new URL('sw.js', document.baseURI), { updateViaCache: 'none' });

/** Resolves once the app can open without internet. Rejects when its files could not all be kept. */
export async function keepApp(): Promise<void> {
  const registration = await register();
  if (registration.active) return;
  const worker = (registration.installing ?? registration.waiting)!;
  await new Promise<void>((resolve, reject) => {
    const look = () => {
      if (worker.state === 'activated') resolve();
      if (worker.state === 'redundant') reject(new Error('The app could not be kept.'));
    };
    worker.addEventListener('statechange', look);
    look();
  });
}

const HOUR = 3_600_000;

/** Calls `onReady` when a newer version has been downloaded and is waiting. */
export function watchForUpdates(onReady: () => void): () => void {
  const stop = new AbortController(), { signal } = stop;
  register().then((registration) => {
    // Without a controller this is the very first version, which is not an update.
    const look = () => { if (registration.waiting && navigator.serviceWorker.controller && !signal.aborted) onReady(); };
    const follow = () => registration.installing?.addEventListener('statechange', look, { signal });
    look();
    follow();
    registration.addEventListener('updatefound', follow, { signal });
    // An installed app can stay open for days, so look again when the person comes back to it.
    let asked = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || Date.now() - asked < HOUR) return;
      asked = Date.now();
      registration.update().catch(() => {});
    }, { signal });
  }).catch(() => {});
  return () => stop.abort();
}

/** Switches to the waiting version and reloads the page. */
export async function updateNow(): Promise<void> {
  const waiting = (await navigator.serviceWorker.getRegistration())?.waiting;
  if (!waiting) return location.reload(); // Another tab has already switched.
  // The browser puts the switch off while the old version is still answering a request, such as for a picture
  // that is just scrolling into view, and may not come back to it. So this asks until it happens.
  const ask = () => waiting.postMessage('update'), again = setInterval(ask, 300);
  navigator.serviceWorker.addEventListener('controllerchange', () => { clearInterval(again); location.reload(); }, { once: true });
  ask();
}
