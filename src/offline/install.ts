// Installing the app. Chrome and Edge hand over an install question to ask later; Safari has only a menu.

interface InstallQuestion extends Event { prompt(): Promise<unknown> }
/** `ask` shows the browser's own question. `phone` and `mac` need steps, because Safari can't be asked. */
export type Install = 'ask' | 'phone' | 'mac' | null;

let question: InstallQuestion | null = null;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());

// The browser may offer this before the first screen is drawn, so listen from the start.
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); question = e as InstallQuestion; tell(); });
addEventListener('appinstalled', () => { question = null; tell(); });

export const isInstalled = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

export function howToInstall(): Install {
  if (isInstalled()) return null;
  if (question) return 'ask';
  // Only Safari's engine has this. Every iPhone and iPad browser uses that engine.
  if ('GestureEvent' in window) return navigator.maxTouchPoints > 1 ? 'phone' : 'mac';
  return null;
}

export function onInstallChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export async function askToInstall(): Promise<void> {
  const asking = question;
  question = null; // Each question can be asked only once. The browser sends a new one if it may be asked again.
  await asking?.prompt();
  tell();
}
