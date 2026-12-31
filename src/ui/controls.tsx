import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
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
export function FileButton(props: { label: string; class?: string; children: ComponentChildren; onFile: (file: File) => void }) {
  return (
    <label class={`control ${props.class ?? ''}`}>
      <input class="sr-only" type="file" accept="image/png,image/jpeg,image/webp" aria-label={props.label}
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = ''; // So choosing the same file again still counts.
          if (file) props.onFile(file);
        }} />
      {props.children}
    </label>
  );
}

function Choice<T extends string>(props: { group: string; value: T; now: T; onPick: (value: T) => void; children: ComponentChildren }) {
  return (
    <label class="control choice">
      <input class="sr-only" type="radio" name={props.group} checked={props.value === props.now} onChange={() => props.onPick(props.value)} />
      {props.children}
    </label>
  );
}

interface MarkProps {
  tool: Tool; onTool: (tool: Tool) => void;
  brushSize: number; onBrushSize: (size: number) => void;
  canUndo: boolean; onUndo: () => void;
  canRedo: boolean; onRedo: () => void;
  marked: boolean; busy: boolean; onRemove: () => void;
}

export function MarkControls(p: MarkProps) {
  const sized = p.tool === 'brush' || p.tool === 'eraser';
  return (
    <>
      <fieldset class="segments tools">
        <legend class="sr-only">Tool</legend>
        {TOOLS.map(({ tool, label, key }) => (
          <Choice key={tool} group="tool" value={tool} now={p.tool} onPick={p.onTool}>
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
        <p class="hint" id="remove-hint">{p.marked ? 'Everything in red will be removed' : 'Mark the watermark first'}</p>
        <button key="remove" type="button" class="primary remove" aria-describedby="remove-hint" disabled={!p.marked || p.busy} onClick={p.onRemove}>
          {p.busy ? 'Removing…' : 'Remove watermark'}
        </button>
      </div>
    </>
  );
}

interface ResultProps {
  split: number; onSplit: (split: number) => void;
  formats: OutputType[]; format: OutputType; onFormat: (format: OutputType) => void;
  busy: boolean; onSave: () => void;
  /** Absent where the device has no share sheet. */
  onShare?: () => void;
  onBack: () => void; onKeepCleaning: () => void;
}

export function ResultControls(p: ResultProps) {
  const save = useRef<HTMLButtonElement>(null);
  // The button that was pressed is gone now, so keyboard users need a new place to stand.
  useEffect(() => { if (document.activeElement === document.body) save.current?.focus({ preventScroll: true }); }, []);
  return (
    <>
      <label class="size compare"><span>After</span>
        <input type="range" aria-label="Compare before and after" min="0" max="100" value={Math.round(p.split * 100)}
          onInput={(e) => p.onSplit(e.currentTarget.valueAsNumber / 100)} />
        <span>Before</span>
      </label>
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
        <button key="save" ref={save} type="button" class="primary" disabled={p.busy} onClick={p.onSave}>{p.busy ? 'Preparing…' : 'Save image'}</button>
      </div>
    </>
  );
}

export function ReplaceDialog({ onKeep, onReplace }: { onKeep: () => void; onReplace: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current!.showModal(), []);
  return (
    <dialog ref={dialog} aria-labelledby="replace-title" onCancel={(e) => { e.preventDefault(); onKeep(); }}>
      <h2 id="replace-title">Replace this picture?</h2>
      <p>Your work on it hasn't been saved.</p>
      <div class="row even">
        <button type="button" onClick={onReplace}>Replace it</button>
        <button type="button" class="primary" autofocus onClick={onKeep}>Keep working</button>
      </div>
    </dialog>
  );
}
