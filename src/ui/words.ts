import type { AiStatus, AiUnavailable } from '../engine/repair';

/** A length of time in words, from milliseconds. */
export function seconds(ms: number): string {
  const whole = Math.round(ms / 1000);
  return ms < 950 ? 'under a second' : whole < 60 ? `${whole} s` : whole < 3600 ? `${Math.floor(whole / 60)} min ${whole % 60} s` : `${Math.floor(whole / 3600)} h ${Math.floor(whole / 60) % 60} min`;
}

/** A guess at the time left. Guesses change, so it is never more exact than it can be. */
export function timeLeft(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  return ms < 50_000 ? 'Less than a minute left' : minutes < 60 ? `About ${Math.max(1, minutes)} min left` : `About ${Math.floor(minutes / 60)} h ${Math.round(minutes % 60 / 5) * 5 % 60} min left`;
}

/** A moment in a video, such as 1:05. */
export const clock = (time: number) => `${Math.floor(time / 60)}:${String(Math.floor(time % 60)).padStart(2, '0')}`;

/** A moment to a tenth of a second, such as 1:05.3. */
export const exact = (time: number) => { const tenths = Math.floor(time * 10 + 0.01); return `${clock(tenths / 10)}.${tenths % 10}`; };

/** When a mark is there, such as "0:03.0 to end". */
export const during = ({ from, to }: { from: number; to: number }) =>
  from === 0 && to === Infinity ? 'whole video' : `${from === 0 ? 'start' : exact(from)} to ${to === Infinity ? 'end' : exact(to)}`;

const percent = (share: number) => `${Math.floor(share * 100)}%`;
export const aiHint = (ai: AiStatus, progress: number) =>
  ai.step === 'download' ? `Loading the AI, ${percent(ai.done)}`
  : ai.step === 'prepare' ? 'Getting the AI ready. This can take a minute'
  : progress ? `AI is repairing, ${percent(progress)}` : 'AI is repairing';

export const FALLBACK: Record<AiUnavailable['reason'], string> = {
  download: "The AI couldn't be downloaded, so Fast mode was used. Check your connection, then go back to marks to try again.",
  device: "The AI couldn't run on this device, so Fast mode was used instead.",
};
