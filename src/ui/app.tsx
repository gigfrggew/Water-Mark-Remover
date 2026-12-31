import { useEffect, useRef, useState } from 'preact/hooks';
import { NothingToRepairFrom } from '../engine/repair';
import type { Edit } from '../masks/edits';
import { add, emptyHistory, redo, undo } from '../masks/history';
import { checkFile, OpenError, openImage, type OpenFailure, type Opened, type OutputType } from '../image/open';
import { NothingMarked, removeMarked } from '../image/remove';
import { canShare, download, encode, outputName, outputTypes, share } from '../image/save';
import { BRUSH, FileButton, MarkControls, ReplaceDialog, ResultControls } from './controls';
import { Icon } from './icons';
import { Stage, type Tool } from './stage';

const OPEN_PROBLEMS: Record<OpenFailure, string> = {
  unsupported: "That file can't be opened here. Choose a JPG, PNG or WebP picture.",
  damaged: 'That picture is damaged or incomplete. Try another copy of it.',
  'too-large': 'That picture is too large for this app. The limit is 50 megapixels.',
  'too-large-here': "This device can't hold a picture that large. Try a smaller copy of it.",
};
const NOTICE = 'Only edit content you own or have permission to edit.';
const TOOL_KEYS: Record<string, Tool> = { r: 'box', b: 'brush', e: 'eraser', h: 'move' };

/** Frees a picture's memory at once. Phones can't wait for the browser to get round to it. */
const release = (canvas: HTMLCanvasElement | null | undefined) => { if (canvas) canvas.width = canvas.height = 0; };

/** Waits until the page has had a chance to show its newest state. Hidden pages never paint, so there is a time limit. */
const painted = () => new Promise<void>((resolve) => {
  requestAnimationFrame(() => setTimeout(resolve));
  setTimeout(resolve, 100);
});

type Job = 'open' | 'remove' | 'save';

export function App() {
  const [picture, setPicture] = useState<Opened | null>(null);
  const [cleaned, setCleaned] = useState<HTMLCanvasElement | null>(null);
  const [history, setHistory] = useState(emptyHistory);
  const [unsaved, setUnsaved] = useState(false);
  /** The marks behind the last saved result. Going back to them loses nothing. */
  const [savedMarks, setSavedMarks] = useState<readonly Edit[] | null>(null);
  const [tool, setTool] = useState<Tool>('box');
  const [brushSize, setBrushSize] = useState(40);
  const [split, setSplit] = useState(0.5);
  const [formats, setFormats] = useState<OutputType[]>(['image/png', 'image/jpeg']);
  const [format, setFormat] = useState<OutputType>('image/png');
  const [busy, setBusy] = useState<Job | null>(null);
  const [problem, setProblem] = useState('');
  const [waiting, setWaiting] = useState<File | null>(null);
  const [dropping, setDropping] = useState(false);
  const encoded = useRef<{ from: HTMLCanvasElement; type: OutputType; blob: Blob } | null>(null);
  const working = useRef(false);

  const dirty = unsaved || history.done.length > 0 && history.done !== savedMarks;

  /** Runs one job at a time and turns anything that goes wrong into a message. */
  async function run(kind: Job, job: () => Promise<void>, explain: (error: unknown) => string) {
    if (working.current) return;
    working.current = true;
    setBusy(kind);
    setProblem('');
    try {
      await painted();
      await job();
    } catch (error) {
      setProblem(explain(error));
    } finally {
      working.current = false;
      setBusy(null);
    }
  }

  const whyNotOpened = (e: unknown) => OPEN_PROBLEMS[e instanceof OpenError ? e.reason : 'damaged'];

  const open = (file: File) => run('open', async () => {
    const next = await openImage(file);
    release(picture?.canvas);
    release(cleaned);
    encoded.current = null;
    setPicture(next);
    setCleaned(null);
    setHistory(emptyHistory);
    setUnsaved(false);
    setFormat(formats.includes(next.type) ? next.type : 'image/png');
  }, whyNotOpened);

  /** Asks before replacing unsaved work, but only once the new file is known to be a picture. */
  const offer = (file: File) => dirty ? run('open', async () => { await checkFile(file); setWaiting(file); }, whyNotOpened) : open(file);

  const remove = () => run('remove', async () => {
    const result = await removeMarked(picture!.canvas, history.done);
    setCleaned(result);
    setSplit(0.5);
    setUnsaved(true);
  }, (e) =>
    e instanceof NothingToRepairFrom ? 'The mark covers the whole picture, so there is nothing left to rebuild it from. Mark only the watermark.'
    : e instanceof NothingMarked ? 'Nothing is marked on the picture. Mark the watermark, then try again.'
    : 'This device ran out of memory for that picture. Close other tabs or apps and try again.');

  function backToMarks() {
    release(cleaned);
    encoded.current = null;
    setCleaned(null);
  }

  function keepCleaning() {
    release(picture!.canvas);
    encoded.current = null;
    setPicture({ ...picture!, canvas: cleaned! });
    setCleaned(null);
    setHistory(emptyHistory);
  }

  async function file(): Promise<[Blob, string]> {
    const kept = encoded.current;
    if (kept?.from !== cleaned || kept?.type !== format) encoded.current = { from: cleaned!, type: format, blob: await encode(cleaned!, format) };
    return [encoded.current!.blob, outputName(picture!.name, format)];
  }
  const saved = () => { setUnsaved(false); setSavedMarks(history.done); };
  const save = () => run('save', async () => {
    download(...await file());
    saved();
  }, () => "The picture couldn't be saved. Try another file type.");

  const sendToApp = () => run('save', async () => {
    if (await share(...await file())) saved();
  }, (e) =>
    // Browsers only open the share sheet soon after a tap. By now the file is ready, so a second tap works.
    (e as Error).name === 'NotAllowedError' ? 'The picture is ready now. Tap Share again.' : "The picture couldn't be shared. Use Save image instead.");

  useEffect(() => { outputTypes().then(setFormats); }, []);

  // These listen on the whole page, and always need the newest state.
  const actions = { offer, undo: () => cleaned ? backToMarks() : setHistory(undo), redo: () => { if (!cleaned) setHistory(redo); }, setTool, setBrushSize };
  const latest = useRef(actions);
  latest.current = actions;
  useEffect(() => {
    const stop = new AbortController();
    const on = <K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void) => addEventListener(type, fn, { signal: stop.signal });
    const blocked = () => working.current || !!document.querySelector('dialog[open]');
    const holdsFile = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    on('dragover', (e) => { if (holdsFile(e)) { e.preventDefault(); setDropping(true); } });
    on('dragleave', (e) => { if (!e.relatedTarget) setDropping(false); });
    on('drop', (e) => {
      if (!holdsFile(e)) return;
      e.preventDefault();
      setDropping(false);
      const file = e.dataTransfer!.files[0];
      if (file && !blocked()) latest.current.offer(file);
    });
    on('paste', (e) => {
      const file = e.clipboardData?.files[0];
      if (file && !blocked()) { e.preventDefault(); latest.current.offer(file); }
    });
    on('keydown', (e) => {
      if (blocked()) return;
      const key = e.key.toLowerCase(), command = e.ctrlKey || e.metaKey, go = latest.current;
      if (command && key === 'z') { e.preventDefault(); e.shiftKey ? go.redo() : go.undo(); }
      else if (command && key === 'y') { e.preventDefault(); go.redo(); }
      else if (command || e.altKey) return;
      else if (TOOL_KEYS[key]) go.setTool(TOOL_KEYS[key]);
      else if (key === '[') go.setBrushSize((s) => Math.max(BRUSH.min, s - 8));
      else if (key === ']') go.setBrushSize((s) => Math.min(BRUSH.max, s + 8));
    });
    return () => stop.abort();
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', ask);
    return () => removeEventListener('beforeunload', ask);
  }, [dirty]);

  const alert = (
    <div class="alert" role="alert">
      {problem && <><p>{problem}</p><button type="button" class="square" aria-label="Dismiss" onClick={() => setProblem('')}><Icon name="close" /></button></>}
    </div>
  );

  if (!picture) return (
    <main class={dropping ? 'start dropping' : 'start'}>
      <div class="welcome">
        <h1>Watermark Remover</h1>
        <p>Paint over a logo or text and it is removed. Your picture stays on this device.</p>
        <FileButton label="Choose an image" class="primary" onFile={offer}>{busy ? 'Opening…' : 'Choose an image'}</FileButton>
        <p class="hint"><span class="mouse-only">Or drop or paste one here. </span>JPG, PNG or WebP.</p>
        {alert}
      </div>
      <p class="hint notice">{NOTICE}</p>
    </main>
  );

  return (
    <main class={dropping ? 'editor dropping' : 'editor'}>
      <h1 class="sr-only">Watermark Remover</h1>
      <header>
        <p class="name" title={picture.name}>{picture.name || 'Pasted picture'}</p>
        <FileButton label="Open another image" disabled={busy === 'remove' || busy === 'save'} onFile={offer}>{busy === 'open' ? 'Opening…' : 'Open another'}</FileButton>
      </header>
      <div class="picture" aria-busy={!!busy}>
        <Stage picture={picture.canvas} cleaned={cleaned} edits={history.done} tool={tool} brushSize={brushSize} split={split}
          onEdit={(edit: Edit) => { if (!working.current) { setProblem(''); setHistory((h) => add(h, edit)); } }} onSplit={setSplit} />
        {alert}
      </div>
      <section class="panel" aria-label={cleaned ? 'Result' : 'Marking tools'}>
        {cleaned
          ? <ResultControls split={split} onSplit={setSplit} formats={formats} format={format} onFormat={setFormat} busy={!!busy} preparing={busy === 'save'}
              onSave={save} onShare={canShare() ? sendToApp : undefined} onBack={backToMarks} onKeepCleaning={keepCleaning} />
          : <MarkControls tool={tool} onTool={setTool} brushSize={brushSize} onBrushSize={setBrushSize}
              canUndo={!busy && history.done.length > 0} onUndo={actions.undo} canRedo={!busy && history.undone.length > 0} onRedo={actions.redo}
              marked={history.done.length > 0} busy={!!busy} removing={busy === 'remove'} onRemove={remove} />}
      </section>
      <p class="sr-only" role="status">{cleaned ? 'Watermark removed. Compare it, then save.' : ''}</p>
      {waiting && <ReplaceDialog onKeep={() => setWaiting(null)} onReplace={() => { const next = waiting; setWaiting(null); open(next); }} />}
    </main>
  );
}
