// Finished pieces of a video, kept on the device so that work can go on after a stop or a closed tab.
import type { Mode } from '../engine/repair';
import type { Edit } from '../masks/edits';

export interface Part {
  /** In the order they were encoded. `timestamp` is a time in the original video. */
  packets: { key: boolean; timestamp: number; duration: number; size: number }[];
  data: ArrayBuffer;
  config: VideoDecoderConfig;
}

/** Everything needed to carry on, including the video itself: after a restart the page can't open files by itself. */
export interface Job { id: string; file: File; edits: readonly Edit[]; mode: Mode; duration: number; layout: 1 }

export interface PartShelf {
  add(part: Part): Promise<void>;
  all(): AsyncIterable<Part>;
  /** When the last finished frame starts, or -Infinity when there is none. */
  reached: number;
}

/** For previews, and for devices that won't store the pieces. */
export function memoryShelf(): PartShelf {
  const parts: Part[] = [];
  return { reached: -Infinity, async add(part) { parts.push(part); this.reached = endOf(part); }, async *all() { yield* parts; } };
}
const endOf = (part: Part) => Math.max(...part.packets.map((p) => p.timestamp));

const answer = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
const done = (work: IDBTransaction) => new Promise<void>((resolve, reject) => { work.oncomplete = () => resolve(); work.onabort = work.onerror = () => reject(work.error); });

async function open(): Promise<IDBDatabase> {
  const request = indexedDB.open('unfinished-video', 1);
  request.onupgradeneeded = () => { request.result.createObjectStore('job'); request.result.createObjectStore('parts', { autoIncrement: true }); };
  return answer(request);
}

/** Starts a new unfinished video, replacing the one before. */
export async function startJob(job: Job): Promise<PartShelf> {
  try {
    const db = await open();
    try {
      const work = db.transaction(['job', 'parts'], 'readwrite');
      work.objectStore('parts').clear();
      work.objectStore('job').clear();
      work.objectStore('job').put({ ...job, reached: -Infinity }, 'job');
      await done(work);
    } finally { db.close(); }
    return storedShelf(-Infinity);
  } catch (error) {
    console.warn('This video can\'t be continued later.', error);
    return memoryShelf();
  }
}

/** The unfinished video, if there is one. */
export async function findJob(): Promise<(Job & { reached: number }) | null> {
  try {
    const db = await open();
    try {
      const job = await answer(db.transaction('job').objectStore('job').get('job')) as (Job & { reached: number }) | undefined;
      return job?.layout === 1 ? job : null;
    } finally { db.close(); }
  } catch { return null; }
}

export class BusyElsewhere extends Error {}
/** Only one tab may work on the stored pieces at a time. */
export async function alone(job: () => Promise<void>): Promise<void> {
  if (!navigator.locks) return job();
  return navigator.locks.request('video-job', { ifAvailable: true }, (lock) => { if (!lock) throw new BusyElsewhere(); return job(); });
}

/** Throws the unfinished video away, but never one with another id. */
export async function forgetJob(id: string): Promise<void> {
  if ((await findJob())?.id !== id) return;
  try {
    const db = await open();
    try {
      const work = db.transaction(['job', 'parts'], 'readwrite');
      work.objectStore('parts').clear();
      work.objectStore('job').clear();
      await done(work);
    } finally { db.close(); }
  } catch { /* Nothing was stored. */ }
}

export function storedShelf(reached: number): PartShelf {
  /** Pieces the device refused, for example because it is full. They are lost when the tab closes, but this run can still finish. */
  const loose: Part[] = [];
  return {
    reached,
    async add(part) {
      this.reached = endOf(part);
      if (!loose.length) {
        try {
          const db = await open();
          try {
            const work = db.transaction(['job', 'parts'], 'readwrite'), jobs = work.objectStore('job');
            work.objectStore('parts').add(part);
            const job = await answer(jobs.get('job'));
            jobs.put({ ...job, reached: this.reached }, 'job');
            return await done(work);
          } finally { db.close(); }
        } catch (error) { console.warn('A finished piece could not be stored.', error); }
      }
      loose.push(part);
    },
    async *all() {
      const db = await open();
      try {
        for (const key of await answer(db.transaction('parts').objectStore('parts').getAllKeys())) yield await answer(db.transaction('parts').objectStore('parts').get(key)) as Part;
      } finally { db.close(); }
      yield* loose;
    },
  };
}
