import { useEffect, useRef, useState } from 'preact/hooks';
import { AI_MEGABYTES, saveAiForOffline } from '../engine/lama';
import { CannotKeep } from '../models/store';
import { canKeepApp, keepApp, updateNow, watchForUpdates } from '../offline/app-copy';
import { askToInstall, howToInstall, isInstalled, onInstallChange } from '../offline/install';
import { useModal } from './controls';
import { Icon } from './icons';

const PROBLEMS = {
  download: "The download didn't finish. Check your connection, then try again. It carries on from where it stopped.",
  full: "There isn't enough free space on this device. Free up about 100 MB, then try again.",
  blocked: "This browser can't keep files right now. That is common in private windows. Try a normal window.",
};

/** Asks the browser not to clear the saved files when the device runs low on space. It may refuse. */
const keepForGood = () => navigator.storage?.persist?.().catch(() => false);

/**
 * Everything about using the app without internet. Lives as long as the app, so a download carries on
 * while a picture is being edited. `canUseAi` and `aiStored` are null until they are known.
 */
export function useOffline(canUseAi: boolean | null, aiStored: boolean | null, onAiStored: () => void) {
  const [app, setApp] = useState<'saving' | 'saved' | 'failed'>('saving');
  const [share, setShare] = useState<number | null>(null);
  const [problem, setProblem] = useState('');
  const [update, setUpdate] = useState(false);
  const download = useRef<AbortController | null>(null);

  const saveApp = () => keepApp().then(() => setApp('saved'), () => setApp('failed'));
  useEffect(() => {
    if (!canKeepApp) return;
    let stop = () => {};
    const start = () => { void saveApp(); stop = watchForUpdates(() => setUpdate(true)); };
    // The page comes first. Keeping a copy of everything waits until the page has loaded.
    if (document.readyState === 'complete') start();
    else addEventListener('load', start, { once: true });
    if (isInstalled()) void keepForGood();
    return () => { removeEventListener('load', start); stop(); };
  }, []);

  async function save() {
    if (download.current) return;
    const stop = download.current = new AbortController();
    setProblem('');
    setShare(0);
    void keepForGood();
    try {
      if (app !== 'saved') { setApp('saving'); await saveApp(); }
      if (canUseAi) await saveAiForOffline(setShare, stop.signal);
      onAiStored();
    } catch (error) {
      if (!stop.signal.aborted) setProblem(PROBLEMS[error instanceof CannotKeep ? error.reason : 'download']);
    } finally {
      download.current = null;
      setShare(null);
    }
  }

  const status: 'off' | 'checking' | 'saving' | 'ready' | 'needed' =
    !canKeepApp ? 'off' : share !== null ? 'saving'
    : canUseAi === null || aiStored === null || app === 'saving' ? 'checking'
    : app === 'saved' && (aiStored || !canUseAi) ? 'ready' : 'needed';
  return { status, share, problem, update, megabytes: canUseAi && !aiStored ? AI_MEGABYTES : 0, save, cancel: () => download.current?.abort() };
}

/** Shown beside the main button, where it is seen without scrolling. */
export const UpdateNotice = ({ offline }: { offline: ReturnType<typeof useOffline> }) => offline.update
  ? <div class="news"><p>A new version is ready.</p><button type="button" onClick={updateNow}>Update now</button></div> : null;

export function OfflinePanel({ offline }: { offline: ReturnType<typeof useOffline> }) {
  const { status, share, problem, megabytes, save, cancel } = offline;
  const [install, setInstall] = useState(howToInstall);
  const [steps, setSteps] = useState(false);
  useEffect(() => onInstallChange(() => setInstall(howToInstall())), []);

  return (
    <section class="offline" aria-label="Offline use and installing">
      <p class={problem ? 'problem' : 'hint ready'} role="status">
        {status === 'saving' ? `Saving for offline use, ${Math.floor(share! * 100)}%`
          : status === 'ready' ? <><Icon name="check" />Ready for offline use</>
          : problem}
      </p>
      <div class="options">
        {status === 'saving' && <button type="button" onClick={cancel}>Cancel</button>}
        {status === 'needed' && <button type="button" onClick={save}>{problem ? 'Try again' : `Save for offline use${megabytes ? ` (${megabytes} MB)` : ''}`}</button>}
        {install && <button type="button" onClick={() => (install === 'ask' ? askToInstall() : setSteps(true))}>{install === 'ask' ? 'Install app' : 'How to install'}</button>}
      </div>
      {steps && <InstallSteps phone={install === 'phone'} onClose={() => setSteps(false)} />}
    </section>
  );
}

function InstallSteps({ phone, onClose }: { phone: boolean; onClose: () => void }) {
  const dialog = useModal();
  return (
    <dialog ref={dialog} aria-labelledby="install-title" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <h2 id="install-title">Install this app</h2>
      <ol>
        {phone
          ? <><li>Tap the Share button in your browser.</li><li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li></>
          : <><li>In the Safari menu bar, choose <b>File</b>.</li><li>Choose <b>Add to Dock</b>, then <b>Add</b>.</li></>}
        <li>Open the new icon while you're online, and check that it says <b>Ready for offline use</b>.</li>
      </ol>
      <div class="row even"><button type="button" class="primary" autofocus onClick={onClose}>Got it</button></div>
    </dialog>
  );
}
