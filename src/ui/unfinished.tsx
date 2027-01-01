import { useEffect, useState } from 'preact/hooks';
import { alone, findJob, forgetJob, type Job } from '../video/parts';

/** Offers to carry on with a video that was stopped, or whose tab was closed. */
export function Unfinished({ busy, onProblem, onContinue }: { busy: boolean; onProblem: (text: string) => void; onContinue: (job: Job & { reached: number }) => void }) {
  const [job, setJob] = useState<(Job & { reached: number }) | null>(null);
  useEffect(() => { void findJob().then(setJob); }, []);
  if (!job) return null;
  return (
    <section class="unfinished" aria-label="Unfinished video">
      <p><b class="file">{job.file.name || 'Your video'}</b> is {Math.floor(Math.min(1, Math.max(0, job.reached / job.duration)) * 100)}% done.</p>
      <div class="options">
        <button type="button" disabled={busy} onClick={() => alone(() => forgetJob(job.id)).then(() => setJob(null), () => onProblem('Another tab is working on this video. Stop it there first.'))}>Discard</button>
        <button type="button" disabled={busy} onClick={() => onContinue(job)}>Continue</button>
      </div>
    </section>
  );
}
