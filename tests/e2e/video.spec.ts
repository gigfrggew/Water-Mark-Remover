import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

// Runs the video code on its own in real Chrome, on the small clips in tests/fixtures/video.
// Each has a white block, the "watermark", at x 200-280, y 120-150.
const clip = (name: string) => ({ name, b64: readFileSync(`tests/fixtures/video/${name}`).toString('base64') });
const BOX = { from: { x: 196, y: 116 }, to: { x: 284, y: 154 } };

test.beforeEach(({ page }) => page.goto('/'));

interface Ask { mode?: 'fast' | 'best'; from?: number; to?: number; box?: typeof BOX; during?: [number, number]; painter?: 'green' | 'broken'; stopAt?: number }
/** Cleans a clip, then opens the result again and describes both. */
const clean = (page: Page, name: string, ask: Ask = {}) => page.evaluate(async ({ b64, name, ask, BOX }) => {
  const load = (path: string) => import(/* @vite-ignore */ path);
  const { openVideo, showFrame } = await load('/src/video/open.ts'), { processVideo } = await load('/src/video/process.ts'), { startJob, findJob, storedShelf, memoryShelf } = await load('/src/video/parts.ts');
  const { timedMask } = await load('/src/masks/source.ts'), { AiUnavailable } = await load('/src/engine/repair.ts');
  // The same copy of the library that the app's code uses. Two copies don't recognise each other's objects.
  const { EncodedPacketSink } = await load((await (await fetch('/src/video/mux.ts')).text()).match(/from "([^"]*mediabunny[^"]*)"/)![1]);
  const file = new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name);
  const video = await openVideo(file), edits: any[] = [{ kind: 'box', ...(ask.box ?? BOX) }];
  if (ask.during) edits.push({ kind: 'time', mark: 0, from: ask.during[0], to: ask.during[1] });
  const painter = ask.painter && (async (image: Float32Array, hole: Float32Array) => {
    if (ask.painter === 'broken') throw new AiUnavailable('device');
    const n = hole.length;
    return image.map((v, i) => (hole[i % n] ? (Math.floor(i / n) === 1 ? 250 : 0) : v * 255));
  });
  const shares: number[] = [], fallbacks: string[] = [];
  const go = (shelf: unknown, signal?: AbortSignal, seen = (_: number) => {}) => processVideo(video, timedMask(video.width, video.height, edits), shelf, {
    mode: ask.mode ?? 'fast', from: ask.from, to: ask.to, painter, signal,
    onProgress: (done: number) => { shares.push(done); seen(done); }, onFallback: (why: Error) => fallbacks.push(why.message),
  });
  let blob: Blob, resumedFrom = 0;
  if (ask.stopAt) {
    const stop = new AbortController(), shelf = await startJob({ id: 'x', file, edits, mode: 'fast', duration: video.duration, layout: 1 });
    await go(shelf, stop.signal, (done) => { if (done > ask.stopAt!) stop.abort(); }).catch((e: Error) => { if (e.name !== 'AbortError') throw e; });
    const job = await findJob();
    resumedFrom = job.reached;
    shares.length = 0;
    blob = await go(storedShelf(job.reached));
  } else blob = await go(memoryShelf());
  const result = await openVideo(new File([blob], 'result'));
  const describe = async (v: any, times: number[]) => {
    const list = async (track: any) => { const out = []; if (track) for await (const p of new EncodedPacketSink(track).packets()) if (p.timestamp >= 0) out.push(p); return out; };
    const frames = (await list(v.track)).map((p) => p.timestamp).sort((a, b) => a - b), sound = await list(v.sound);
    const at = async (time: number, x: number, y: number) => { await showFrame(v, time); const d = v.frame.getContext('2d').getImageData(x - 4, y - 4, 9, 9).data; return [0, 1, 2].map((c) => d.filter((_: number, i: number) => i % 4 === c).reduce((a: number, b: number) => a + b, 0) / 81); };
    const looks = [];
    for (const time of times) looks.push({ mark: await at(time, Math.round((edits[0].from.x + edits[0].to.x) / 2), Math.round((edits[0].from.y + edits[0].to.y) / 2)), away: await at(time, 40, 60) });
    return { width: v.width, height: v.height, duration: v.duration, frames, sound: sound.length, soundBytes: sound.reduce((s: number, p: any) => s + p.byteLength, 0), firstSound: sound[0]?.timestamp, looks, losses: v.losses };
  };
  const last = Math.min(ask.to ?? Infinity, video.duration) - (ask.from ?? 0), times = [0, last / 2, last - 0.05];
  return { type: blob.type, before: await describe(video, times.map((t) => t + (ask.from ?? 0))), after: await describe(result, times), shares, fallbacks, resumedFrom };
}, { ...clip(name), ask, BOX });
type Cleaned = Awaited<ReturnType<typeof clean>>;

function sameVideo({ before, after }: Cleaned) {
  expect([after.width, after.height]).toEqual([before.width, before.height]);
  expect(after.frames).toHaveLength(before.frames.length);
  after.frames.forEach((time, i) => expect(Math.abs(time - before.frames[i])).toBeLessThan(0.002));
  expect(after.duration).toBeCloseTo(before.duration, 1);
  expect(after.sound).toBe(before.sound);
  expect(after.soundBytes).toBe(before.soundBytes); // copied, not made again
  after.looks.forEach(({ away }, i) => away.forEach((v, c) => expect(Math.abs(v - before.looks[i].away[c])).toBeLessThan(6)));
}
/** Sound before time 0 is silent filler and is not counted. */
const markGone = ({ before, after }: Cleaned) => after.looks.forEach(({ mark }, i) => {
  expect(Math.min(...before.looks[i].mark)).toBeGreaterThan(225);
  expect(Math.min(...mark)).toBeLessThan(190);
});

for (const [name, what, type] of [['still.mp4', 'a still clip', 'video/mp4'], ['moving.mp4', 'a moving clip', 'video/mp4'], ['scenes.mp4', 'a clip with scene cuts', 'video/mp4'], ['clip.webm', 'a WebM clip', 'video/webm']] as const) {
  test(`${what} loses its mark and keeps its size, frames and sound`, async ({ page }) => {
    const made = await clean(page, name);
    expect(made.type).toBe(type);
    expect(made.before.sound).toBeGreaterThan(20);
    sameVideo(made);
    markGone(made);
    expect(made.shares.at(-1)).toBeGreaterThan(0.98);
  });
}

test('a mark with its own time changes nothing before or after it', async ({ page }) => {
  // Looked at after 0, 1.5 and 2.95 seconds.
  const { before, after } = await clean(page, 'still.mp4', { during: [1, 2] }), marks = after.looks.map(({ mark }) => Math.min(...mark));
  expect(after.frames).toHaveLength(before.frames.length);
  expect(marks[0]).toBeGreaterThan(225);
  expect(marks[1]).toBeLessThan(190);
  expect(marks[2]).toBeGreaterThan(225);
});

test('a moving picture gets its real background back', async ({ page }) => {
  // In moving.mp4 the background slides 6 pixels a frame, so what the mark hides is seen a moment later or earlier.
  const wrong = await page.evaluate(async (b64) => {
    const load = (path: string) => import(/* @vite-ignore */ path);
    const { openVideo, showFrame } = await load('/src/video/open.ts'), { processVideo } = await load('/src/video/process.ts'), { memoryShelf } = await load('/src/video/parts.ts'), { timedMask } = await load('/src/masks/source.ts');
    const video = await openVideo(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'x'));
    const made = await openVideo(new File([await processVideo(video, timedMask(320, 180, [{ kind: 'box', from: { x: 196, y: 116 }, to: { x: 284, y: 154 } }]), memoryShelf(), { mode: 'fast' })], 'y'));
    const out = [];
    for (const n of [4, 12, 20, 30]) {
      await showFrame(made, (n + 0.5) / 24);
      const { data } = made.frame.getContext('2d').getImageData(200, 120, 80, 30);
      let sum = 0;
      for (let i = 0; i < 2400; i++) { const x = 200 + i % 80, y = 120 + Math.floor(i / 80); sum += Math.abs(data[i * 4] - (110 + 50 * Math.sin((x + 6 * n) / 9))) + Math.abs(data[i * 4 + 1] - (110 + 50 * Math.cos(y / 7))); }
      out.push(sum / 4800);
    }
    return out;
  }, clip('moving.mp4').b64);
  for (const off of wrong) expect(off).toBeLessThan(9);
});

test('each scene is repaired from its own colours', async ({ page }) => {
  const { after } = await clean(page, 'scenes.mp4');
  const [, blue, green] = after.looks.map(({ mark }) => mark);
  expect(blue[2] - blue[0]).toBeGreaterThan(80);
  expect(green[1] - green[0]).toBeGreaterThan(50);
});

test('a sideways phone video comes out upright with its uneven timing', async ({ page }) => {
  // Shown upright the phone clip is 320 x 180 again, or turned around; find the white block either way.
  const made = await clean(page, 'phone.mov');
  sameVideo(made);
  markGone(made);
  const gaps = made.after.frames.slice(1).map((t, i) => t - made.after.frames[i]);
  expect(Math.max(...gaps) / Math.min(...gaps)).toBeGreaterThan(1.5);
});

test('a preview covers just its stretch, with the right sound', async ({ page }) => {
  const { before, after } = await clean(page, 'still.mp4', { from: 1, to: 2 });
  expect(after.duration).toBeCloseTo(1, 1);
  expect(after.frames[0]).toBe(0);
  expect(after.frames).toHaveLength(24);
  expect(after.sound / before.sound).toBeCloseTo(1 / 3, 1);
  expect(after.firstSound).toBeLessThan(0.05);
});

test('after a stop it carries on from the last finished piece', async ({ page }) => {
  const made = await clean(page, 'still.mp4', { stopAt: 0.85 });
  expect(made.resumedFrom).toBeGreaterThan(1.5);
  expect(made.shares[0]).toBeGreaterThan(0.5);
  sameVideo(made);
  markGone(made);
});

test('pieces from a different encoder are refused instead of making a broken file', async ({ page }) => {
  expect(await page.evaluate(async (b64) => {
    const load = (path: string) => import(/* @vite-ignore */ path);
    const { openVideo } = await load('/src/video/open.ts'), { processVideo } = await load('/src/video/process.ts'), { memoryShelf } = await load('/src/video/parts.ts'), { timedMask } = await load('/src/masks/source.ts');
    const video = await openVideo(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'x')), shelf = memoryShelf(), add = shelf.add;
    shelf.add = function (part: any) { part.config = { ...part.config, description: this.reached > 0 ? part.config.description : new Uint8Array([1, 2, 3]) }; return add.call(this, part); };
    return processVideo(video, timedMask(320, 180, [{ kind: 'box', from: { x: 196, y: 116 }, to: { x: 284, y: 154 } }]), shelf, { mode: 'fast' }).then(() => 'made', (e: Error) => e.name);
  }, clip('still.mp4').b64)).toBe('PiecesDiffer');
});

test('the AI paints the frames in Best mode', async ({ page }) => {
  const { after, fallbacks } = await clean(page, 'still.mp4', { mode: 'best', painter: 'green', to: 0.5 });
  expect(fallbacks).toEqual([]);
  for (const { mark } of after.looks) { expect(mark[1]).toBeGreaterThan(200); expect(mark[0]).toBeLessThan(60); }
});

test('if the AI breaks, Fast mode finishes the video and says so once', async ({ page }) => {
  const made = await clean(page, 'still.mp4', { mode: 'best', painter: 'broken', to: 0.5 });
  expect(made.fallbacks).toEqual(['device']);
  markGone(made);
});

for (const [name, body, reason] of [
  ['old-format.mp4', null, 'unsupported'], ['long.mp4', null, 'too-long'], ['damaged', 'AAAAGGZ0eXBpc29tAAACAGlzb21pc28y', 'damaged'],
] as const) {
  test(`a video that can't be used gives its own reason: ${reason}`, async ({ page }) => {
    expect(await page.evaluate(async (b64) => {
      const { openVideo } = await import(/* @vite-ignore */ '/src/video/open.ts' as string);
      return openVideo(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'x')).then(() => 'opened', (e: { reason?: string }) => e.reason ?? String(e));
    }, body ?? clip(name).b64)).toBe(reason);
  });
}
