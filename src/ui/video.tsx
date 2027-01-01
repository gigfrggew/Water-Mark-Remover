import { useEffect, useRef, useState } from 'preact/hooks';
import type { AiStatus, AiUnavailable, Mode } from '../engine/repair';
import { NothingToRepairFrom } from '../engine/repair';
import type { Edit } from '../masks/edits';
import { renderMask } from '../masks/edits';
import { fixedMask } from '../masks/source';
import { NothingMarked } from '../image/remove';
import { download } from '../image/save';
import { showFrame, type OpenedVideo } from '../video/open';
import { alone, BusyElsewhere, findJob, forgetJob, memoryShelf, startJob, storedShelf, type Job } from '../video/parts';
import { processVideo } from '../video/process';
import { Choice, MarkControls, type MarkProps } from './controls';
import { Icon } from './icons';
import { Stage } from './stage';
import { aiHint, clock, FALLBACK, seconds, timeLeft } from './words';

const PREVIEW = 5;

interface Shown { kind: 'preview' | 'result'; url: string; blob: Blob; from: number }
interface Props {
  video: OpenedVideo;
  /** An unfinished video that was picked up again. */
  resume: (Job & { reached: number }) | null;
  marks: Omit<MarkProps, 'marked' | 'busy' | 'removing' | 'onRemove' | 'onCancel' | 'mode' | 'onMode' | 'hint'>;
  edits: readonly Edit[];
  onEdit: (edit: Edit) => void;
  canUseAi: boolean;
  aiStored: boolean | null;
  busy: boolean;
  /** Runs one job at a time for the whole app, and shows what went wrong. */
  run: (job: () => Promise<void>, explain: (error: unknown) => string) => Promise<void>;
  onProblem: (text: string) => void;
  onUnsaved: (unsaved: boolean) => void;
  onAiUsed: () => void;
  /** What Undo does while a finished video is shown. */
  back: { current: (() => void) | null };
  children: preact.ComponentChildren;
}

export function VideoScreen({ video, resume, marks, edits, onEdit, canUseAi, aiStored, busy, run, onProblem, onUnsaved, onAiUsed, back, children }: Props) {
  const [mode, setMode] = useState<Mode>(resume?.mode ?? 'fast');
  const [time, setTime] = useState(0);
  const [frame, setFrame] = useState(0);
  const [working, setWorking] = useState<'preview' | 'result' | null>(null);
  const [progress, setProgress] = useState<{ done: number; left: number | null }>({ done: 0, left: null });
  const [ai, setAi] = useState<AiStatus | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [note, setNote] = useState('');
  /** The unfinished work on the device, when it belongs to this video. */
  const [started, setStarted] = useState<{ id: string; edits: readonly Edit[]; mode: Mode; reached: number } | null>(resume && { id: resume.id, edits, mode: resume.mode, reached: resume.reached });
  /** The name of another unfinished video, which starting this one would replace. */
  const [other, setOther] = useState('');
  const stop = useRef<AbortController | null>(null), wantedTime = useRef(0);

  useEffect(() => { if (!resume) void findJob().then((job) => setOther(job ? job.file.name : '')); }, []);
  useEffect(() => () => { stop.current?.abort(); }, []);
  useEffect(() => () => { if (shown) URL.revokeObjectURL(shown.url); }, [shown]);

  const canContinue = !!started && started.edits === edits && started.mode === mode && started.reached > -Infinity;
  const share = started ? Math.min(1, Math.max(0, started.reached / video.duration)) : 0;

  async function seek(to: number) {
    setTime(wantedTime.current = to);
    if (await showFrame(video, to, () => wantedTime.current === to && !!video.frame.width).catch(() => false)) setFrame((n) => n + 1);
  }

  const work = (kind: 'preview' | 'result') => run(async () => {
    const mask = renderMask(video.width, video.height, edits);
    if (!mask.data.includes(255)) throw new NothingMarked();
    if (!mask.data.includes(0)) throw new NothingToRepairFrom();
    const control = stop.current = new AbortController(), began = performance.now(), awake = stayAwake();
    let fellBack: AiUnavailable | null = null, usedAi = false;
    setProgress({ done: 0, left: null });
    setWorking(kind);
    try {
      const whole = kind === 'result', make = async () => {
        const from = whole ? 0 : Math.max(0, Math.min(time, video.duration - PREVIEW));
        // Another tab may have replaced it since.
        const again = canContinue && (await findJob())?.id === started!.id, id = again ? started!.id : crypto.randomUUID();
        const parts = !whole ? memoryShelf() : again ? storedShelf(started!.reached) : await startJob({ id, file: video.file, edits, mode, duration: video.duration, layout: 1 });
        if (whole) setOther('');
        try {
          const blob = await processVideo(video, fixedMask(mask), parts, {
            mode, signal: control.signal, ...(whole ? {} : { from, to: from + PREVIEW }),
            onProgress: (done, left) => setProgress({ done, left }),
            onStatus: (status) => { setAi(status); if (status.step === 'paint') usedAi = true; },
            onFallback: (why) => { fellBack = why; setAi(null); console.warn('Fast mode took over from the AI.', why.reason, why.cause); },
          });
          setShown({ kind, blob, url: URL.createObjectURL(blob), from });
          setNote(`${whole ? 'Done' : `Preview of ${Math.round(Math.min(PREVIEW, video.duration))} s made`}${usedAi && !fellBack ? ' with AI' : ''} in ${seconds(performance.now() - began)}`);
          if (whole) onUnsaved(true);
          if (fellBack) onProblem(FALLBACK[(fellBack as AiUnavailable).reason]);
        } finally {
          if (whole) setStarted({ id, edits, mode, reached: parts.reached });
        }
      };
      await (whole ? alone(make) : make());
    } catch (e) {
      if ((e as Error).name === 'PiecesDiffer') setStarted(null);
      throw e;
    } finally {
      stop.current = null;
      setWorking(null);
      setAi(null);
      awake.end();
      onAiUsed();
    }
  }, (e) =>
    e instanceof NothingMarked ? 'Nothing is marked on the video. Mark the watermark, then try again.'
    : e instanceof NothingToRepairFrom ? 'The mark covers the whole video, so there is nothing left to rebuild it from. Mark only the watermark.'
    : e instanceof BusyElsewhere ? 'Another tab is already working on a video. Wait for it, or stop it there first.'
    : (e as Error).name === 'PiecesDiffer' ? "The browser has changed since this video was started, so the saved progress doesn't fit any more. Remove from video starts it again."
    : 'Something went wrong while making the video. What was finished is kept, so try again to continue.');

  const close = () => setShown(null);
  back.current = shown ? close : null;
  useEffect(() => () => { back.current = null; }, []);

  const save = () => run(async () => {
    download(shown!.blob, resultName(video));
    onUnsaved(false);
    if (started) await forgetJob(started.id);
    setStarted(null);
  }, () => "The video couldn't be saved. Check the free space on this device, then try again.");

  const file = shown && new File([shown.blob], resultName(video), { type: shown.blob.type });
  const canSend = !!file && matchMedia('(pointer: coarse)').matches && !!navigator.canShare?.({ files: [file] });
  const send = () => run(async () => {
    try { await navigator.share({ files: [file!] }); } catch (e) { if ((e as Error).name === 'AbortError') return; throw e; }
    onUnsaved(false);
  }, () => "The video couldn't be shared. Use Save video instead.");

  const percent = `${Math.floor(progress.done * 100)}%`;
  const hint = working
    ? ai && ai.step !== 'paint' ? aiHint(ai, 0) : `${working === 'preview' ? 'Making the preview' : 'Working'}, ${percent}${progress.left === null ? '' : `. ${timeLeft(progress.left)}`}`
    : !edits.length ? 'Mark the watermark first'
    : canContinue ? 'Stopped. Your progress is saved'
    : other ? `Starting replaces your unfinished video ${other}`
    : mode === 'best' ? aiStored === false ? 'Downloads the AI first (41 MB). Try a preview' : 'AI can take hours on moving video. Try a preview'
    : 'Try a preview before the whole video';

  if (shown) return (
    <>
      <div class="picture"><Player shown={shown} original={video.file} />{children}</div>
      <section class="panel" aria-label="Result">
        <p class="hint note">{note}</p>
        <div class="row even">
          <button type="button" disabled={busy} onClick={close}>Back to marks</button>
          {canSend && shown.kind === 'result' && <button type="button" disabled={busy} onClick={send}>Share</button>}
        </div>
        {shown.kind === 'result'
          ? <button type="button" class="primary" disabled={busy} onClick={save}>Save video</button>
          : <button type="button" class="primary remove" disabled={busy} onClick={() => { close(); void work('result'); }}>Remove from whole video</button>}
      </section>
      <p class="sr-only" role="status">{note}. Play it to check, then {shown.kind === 'result' ? 'save' : 'clean the whole video'}.</p>
    </>
  );
  return (
    <>
      <div class="picture filmed" aria-busy={busy}>
        <div class="screen">
          <Stage picture={video.frame} frame={frame} cleaned={null} edits={edits} tool={marks.tool} brushSize={marks.brushSize} split={0} onSplit={() => {}} onEdit={onEdit} />
          {children}
        </div>
        <label class="times">
          <input type="range" aria-label="Frame to mark" min="0" max={Math.max(0.01, video.duration)} step="0.01" value={time} disabled={busy}
            aria-valuetext={`${clock(time)} of ${clock(video.duration)}`} onInput={(e) => void seek(e.currentTarget.valueAsNumber)} />
          <span class="hint">{clock(time)} / {clock(video.duration)}</span>
        </label>
      </div>
      <section class="panel" aria-label="Marking tools">
        <MarkControls {...marks} marked={edits.length > 0} busy={busy} removing={!!working} hint={hint}
          mode={canUseAi ? mode : undefined} onMode={setMode} onCancel={() => stop.current?.abort()} cancelLabel={working === 'result' ? 'Stop' : 'Cancel'}
          onRemove={() => work('result')} removeLabel={canContinue ? `Continue from ${Math.floor(share * 100)}%` : 'Remove from video'}
          extra={<button key="preview" type="button" disabled={!edits.length || busy} onClick={() => work('preview')}><Icon name="play" />Preview</button>} />
      </section>
      <p class="sr-only" role="status">{working ? 'Working on the video.' : ''}</p>
    </>
  );
}

const resultName = ({ name, container }: OpenedVideo) => `${name.replace(/\.(mp4|m4v|mov|webm|mkv)$/i, '').replace(/-clean$/, '') || 'video'}-clean.${container}`;

/** Plays the result, or the original at the same moment. */
function Player({ shown, original }: { shown: Shown; original: File }) {
  const player = useRef<HTMLVideoElement>(null), at = useRef(0);
  const [side, setSide] = useState<'before' | 'after'>('after');
  const [before, setBefore] = useState('');
  useEffect(() => { const url = URL.createObjectURL(original); setBefore(url); return () => URL.revokeObjectURL(url); }, [original]);
  function pick(next: 'before' | 'after') {
    const now = player.current!.currentTime;
    at.current = next === 'before' ? now + shown.from : Math.max(0, now - shown.from);
    setSide(next);
  }
  return (
    <div class="player">
      <video ref={player} src={side === 'after' ? shown.url : before} controls playsInline aria-label={side === 'after' ? 'Cleaned video' : 'Original video'}
        onLoadedMetadata={(e) => { e.currentTarget.currentTime = at.current; }} />
      <fieldset class="segments sides">
        <legend class="sr-only">Show</legend>
        <Choice group="side" value="before" now={side} onPick={pick}><span>Before</span></Choice>
        <Choice group="side" value="after" now={side} onPick={pick}><span>After</span></Choice>
      </fieldset>
    </div>
  );
}

/** Keeps the screen on while working. The browser drops this when the page is hidden, so ask again on return. */
function stayAwake() {
  let lock: WakeLockSentinel | null = null, over = false;
  const ask = () => { if (!document.hidden) navigator.wakeLock?.request('screen').then((got) => { if (over) void got.release(); else lock = got; }, () => {}); };
  ask();
  document.addEventListener('visibilitychange', ask);
  return { end: () => { over = true; document.removeEventListener('visibilitychange', ask); void lock?.release().catch(() => {}); } };
}
