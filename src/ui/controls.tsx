import type { ComponentChildren, RefObject } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import type { Mode } from '../engine/repair';
import type { OutputType } from '../image/open';
import { Icon, type IconName } from './icons';
import type { Tool } from './stage';

export const BRUSH = { min: 8, max: 160, step: 4 };

const TOOLS: { tool: Tool; label: string; key: string }[] = [
  { tool: 'box', label: 'Box', key: 'R' },
  { tool: 'brush', label: 'Brush', key: 'B' },
  { tool: 'eraser', label: 'Eraser', key: 'E' },
  { tool: 'move', label: 'Move', key: 'H' },
];

const FORMATS: Record<OutputType, string> = { 'image/png': 'PNG', 'image/jpeg': 'JPG', 'image/webp': 'WebP' };

/** A file button. The real input stays in the page, so keyboards and screen readers can use it. */
export function FileButton(props: { label: string; class?: string; disabled?: boolean; children: ComponentChildren; onFile: (file: File) => void }) {
  return (
    <label class={`control ${props.class ?? ''}`}>
      <input class="sr-only" type="file" accept="image/png,image/jpeg,image/webp,video/mp4,video/quicktime,video/webm" aria-label={props.label} disabled={props.disabled}
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = ''; // So choosing the same file again still counts.
          if (file) props.onFile(file);
        }} />
      {props.children}
    </label>
  );
}

export function Choice<T extends string>(props: { group: string; value: T; now: T; onPick: (value: T) => void; input?: RefObject<HTMLInputElement | null>; children: ComponentChildren }) {
  return (
    <label class="control choice">
      <input ref={props.input} class="sr-only" type="radio" name={props.group} checked={props.value === props.now} onChange={() => props.onPick(props.value)} />
      {props.children}
    </label>
  );
}

export interface MarkProps {
  tool: Tool; onTool: (tool: Tool) => void;
  brushSize: number; onBrushSize: (size: number) => void;
  canUndo: boolean; onUndo: () => void;
  canRedo: boolean; onRedo: () => void;
  marked: boolean; busy: boolean; removing: boolean; onRemove: () => void; onCancel: () => void;
  /** Absent where the AI can't run, so there is nothing to choose. */
  mode?: Mode; onMode: (mode: Mode) => void;
  /** What is happening, or what pressing the button will do. */
  hint: string;
  removeLabel?: string; cancelLabel?: string;
  /** Another button beside the main one. */
  extra?: ComponentChildren;
}

/** When the button that was pressed is gone, gives keyboard users a new place to stand. Disabled buttons can't take it, so it waits for the work to end. */
const usePlace = (place: RefObject<HTMLElement | null>, busy: boolean) =>
  useEffect(() => { if (!busy && document.activeElement === document.body) place.current?.focus({ preventScroll: true }); }, [busy]);

export function MarkControls(p: MarkProps) {
  const tools = useRef<HTMLInputElement>(null);
  usePlace(tools, p.busy);
  const sized = p.tool === 'brush' || p.tool === 'eraser';
  return (
    <>
      <fieldset class="segments tools">
        <legend class="sr-only">Tool</legend>
        {TOOLS.map(({ tool, label, key }) => (
          <Choice key={tool} group="tool" value={tool} now={p.tool} onPick={p.onTool} input={tool === p.tool ? tools : undefined}>
            <Icon name={tool as IconName} /><span>{label}</span><kbd aria-hidden="true">{key}</kbd>
          </Choice>
        ))}
      </fieldset>
      <div class="row">
        <button type="button" class="square" aria-label="Undo" disabled={!p.canUndo} onClick={p.onUndo}><Icon name="undo" /></button>
        <button type="button" class="square" aria-label="Redo" disabled={!p.canRedo} onClick={p.onRedo}><Icon name="redo" /></button>
        {sized
          ? <label class="size"><span>Size</span>
              <input type="range" aria-label="Brush size" {...BRUSH} value={p.brushSize} onInput={(e) => p.onBrushSize(e.currentTarget.valueAsNumber)} />
            </label>
          : <p class="hint">{p.tool === 'box' ? 'Drag across the watermark' : 'Drag to move the picture'}</p>}
      </div>
      <div class="finish">
        <p class="hint" id="remove-hint">{p.hint}</p>
        <div class="go">
          {p.removing ? <button key="cancel" type="button" onClick={p.onCancel}>{p.cancelLabel ?? 'Cancel'}</button>
            : p.mode && <fieldset key="mode" class="segments">
              <legend class="sr-only">Repair with</legend>
              <Choice group="mode" value="best" now={p.mode} onPick={p.onMode}><span>AI</span></Choice>
              <Choice group="mode" value="fast" now={p.mode} onPick={p.onMode}><span>Fast</span></Choice>
            </fieldset>}
          {!p.removing && p.extra}
          <button key="remove" type="button" class="primary remove" aria-describedby="remove-hint" disabled={!p.marked || p.busy} onClick={p.onRemove}>
            {p.removing ? 'Removing…' : p.removeLabel ?? 'Remove watermark'}
          </button>
        </div>
      </div>
    </>
  );
}

interface ResultProps {
  split: number; onSplit: (split: number) => void;
  formats: OutputType[]; format: OutputType; onFormat: (format: OutputType) => void;
  busy: boolean; preparing: boolean; onSave: () => void;
  /** Absent where the device has no share sheet. */
  onShare?: () => void;
  onBack: () => void; onKeepCleaning: () => void;
  /** How the picture was repaired and how long it took. */
  note: string;
}

export function ResultControls(p: ResultProps) {
  const save = useRef<HTMLButtonElement>(null);
  usePlace(save, p.busy);
  return (
    <>
      <label class="size compare"><span>Compare</span>
        <input type="range" aria-label="Compare before and after" min="0" max="100" value={Math.round(p.split * 100)}
          onInput={(e) => p.onSplit(e.currentTarget.valueAsNumber / 100)} />
      </label>
      <p class="hint note">{p.note}</p>
      <fieldset class="segments">
        <legend class="sr-only">File type</legend>
        {p.formats.map((f) => <Choice key={f} group="format" value={f} now={p.format} onPick={p.onFormat}><span>{FORMATS[f]}</span></Choice>)}
      </fieldset>
      <div class="row even">
        <button type="button" disabled={p.busy} onClick={p.onBack}>Back to marks</button>
        <button type="button" disabled={p.busy} onClick={p.onKeepCleaning}>Keep cleaning</button>
      </div>
      <div class="row even finish">
        {p.onShare && <button type="button" disabled={p.busy} onClick={p.onShare}>Share</button>}
        <button key="save" ref={save} type="button" class="primary" disabled={p.busy} onClick={p.onSave}>{p.preparing ? 'Preparing…' : 'Save image'}</button>
      </div>
    </>
  );
}

/** Opens a dialog for as long as it is on the page. */
export function useModal() {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const box = dialog.current!;
    box.showModal();
    return () => box.close(); // Closing puts the focus back where it was.
  }, []);
  return dialog;
}

export function ReplaceDialog({ onKeep, onReplace }: { onKeep: () => void; onReplace: () => void }) {
  const dialog = useModal();
  return (
    <dialog ref={dialog} aria-labelledby="replace-title" onCancel={(e) => { e.preventDefault(); onKeep(); }}>
      <h2 id="replace-title">Replace your work?</h2>
      <p>What you have open hasn't been saved.</p>
      <div class="row even">
        <button type="button" onClick={onReplace}>Replace it</button>
        <button type="button" class="primary" autofocus onClick={onKeep}>Keep working</button>
      </div>
    </dialog>
  );
}
