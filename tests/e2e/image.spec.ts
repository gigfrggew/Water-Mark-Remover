import { expect, test, type Page } from '@playwright/test';
import { hugePng, logoPicture, png, rotatedJpeg } from '../fixtures/files';

type OpenModule = typeof import('../../src/image/open');
type RemoveModule = typeof import('../../src/image/remove');
type SaveModule = typeof import('../../src/image/save');

test.beforeEach(({ page }) => page.goto('/'));

/** Opens a file through the real module and reports what the user would get. */
const open = (page: Page, file: Buffer, probes: [number, number][] = []) =>
  page.evaluate(async ({ b64, probes }) => {
    const { openImage } = (await import('/src/image/open.ts' as string)) as OpenModule;
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    try {
      const { canvas } = await openImage(new File([bytes], 'x.bin'));
      const g = canvas.getContext('2d')!;
      return { size: [canvas.width, canvas.height], px: probes.map(([x, y]) => [...g.getImageData(x, y, 1, 1).data]), reason: null };
    } catch (e) {
      return { size: null, px: [], reason: (e as { reason?: string }).reason ?? String(e) };
    }
  }, { b64: file.toString('base64'), probes });

test('a phone photo tagged as rotated opens upright', async ({ page }) => {
  // Stored 80 x 40 with red on the left. Turned clockwise, red belongs at the top.
  const jpeg = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 80; c.height = 40;
    const g = c.getContext('2d')!; g.fillStyle = 'blue'; g.fillRect(0, 0, 80, 40); g.fillStyle = 'red'; g.fillRect(0, 0, 40, 40);
    return c.toDataURL('image/jpeg', 1).split(',')[1];
  });
  const got = await open(page, rotatedJpeg(Buffer.from(jpeg, 'base64')), [[20, 10], [20, 70]]);
  expect(got.size).toEqual([40, 80]);
  expect(got.px[0][0]).toBeGreaterThan(200);
  expect(got.px[1][2]).toBeGreaterThan(200);
});

test('a transparent picture stays transparent', async ({ page }) => {
  const got = await open(page, png(20, 10, (x) => (x < 10 ? [255, 0, 0, 255] : [0, 0, 0, 0])), [[5, 5], [15, 5]]);
  expect(got.px).toEqual([[255, 0, 0, 255], [0, 0, 0, 0]]);
});

test('files that cannot be used each give their own reason', async ({ page }) => {
  expect((await open(page, Buffer.from('just some text, not a picture'))).reason).toBe('unsupported');
  expect((await open(page, Buffer.alloc(0))).reason).toBe('unsupported');
  expect((await open(page, logoPicture().subarray(0, 60))).reason).toBe('damaged');
  expect((await open(page, hugePng(10_000, 5_100))).reason).toBe('too-large');
});

test('removing and saving as PNG keeps the size and every pixel outside the mark', async ({ page }) => {
  const got = await page.evaluate(async (b64) => {
    const { openImage } = (await import('/src/image/open.ts' as string)) as OpenModule;
    const { removeMarked } = (await import('/src/image/remove.ts' as string)) as RemoveModule;
    const { encode } = (await import('/src/image/save.ts' as string)) as SaveModule;
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const { canvas } = await openImage(new File([bytes], 'logo.png'));
    const read = (c: HTMLCanvasElement) => c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    const before = read(canvas).slice();
    const cleaned = await removeMarked(canvas, [{ kind: 'box', from: { x: 198, y: 138 }, to: { x: 282, y: 172 } }]);
    const sourceUntouched = read(canvas).every((v, i) => v === before[i]);
    const again = await openImage(new File([await encode(cleaned, 'image/png')], 'saved.png'));
    const after = read(again.canvas);
    let changedOutside = 0, worstInside = 0;
    for (let y = 0; y < 200; y++) for (let x = 0; x < 320; x++) {
      const o = (y * 320 + x) * 4, inside = x >= 198 && x < 282 && y >= 138 && y < 172;
      const want = [60 + (x >> 2), 120 + (y >> 2), 210, 255];
      for (let c = 0; c < 4; c++) {
        if (!inside && after[o + c] !== before[o + c]) changedOutside++;
        if (inside) worstInside = Math.max(worstInside, Math.abs(after[o + c] - want[c]));
      }
    }
    return { size: [again.canvas.width, again.canvas.height], changedOutside, worstInside, sourceUntouched };
  }, logoPicture().toString('base64'));
  expect(got.size).toEqual([320, 200]);
  expect(got.changedOutside).toBe(0);
  expect(got.worstInside).toBeLessThanOrEqual(4);
  expect(got.sourceUntouched).toBe(true);
});

test('saving a transparent picture as JPG puts it on white, not black', async ({ page }) => {
  const got = await page.evaluate(async () => {
    const { encode } = (await import('/src/image/save.ts' as string)) as SaveModule;
    const { openImage } = (await import('/src/image/open.ts' as string)) as OpenModule;
    const c = document.createElement('canvas'); c.width = c.height = 16; c.getContext('2d');
    const blob = await encode(c, 'image/jpeg');
    const { canvas } = await openImage(new File([blob], 'a.jpg'));
    return { type: blob.type, px: [...canvas.getContext('2d')!.getImageData(8, 8, 1, 1).data] };
  });
  expect(got.type).toBe('image/jpeg');
  expect(Math.min(...got.px)).toBeGreaterThan(250);
});

test('a device that silently gives a blank canvas is noticed', async ({ page }) => {
  // Older iPhones hand out a canvas for a very large photo, but nothing drawn on it sticks.
  await page.evaluate(() => {
    const real = CanvasRenderingContext2D.prototype.getImageData;
    CanvasRenderingContext2D.prototype.getImageData = function (x, y, w, h) { return this.canvas.width > 300 ? new ImageData(w, h) : real.call(this, x, y, w, h); };
  });
  expect((await open(page, png(200, 10, () => [9, 9, 9, 255]))).reason).toBeNull();
  expect((await open(page, png(400, 10, () => [9, 9, 9, 255]))).reason).toBe('too-large-here');
});

test('a see-through watermark is lifted off, and only its thin edges are painted new', async ({ page }) => {
  const got = await page.evaluate(async () => {
    const { removeMarked } = (await import('/src/image/remove.ts' as string)) as RemoveModule;
    const canvas = document.createElement('canvas'); canvas.width = 500; canvas.height = 340;
    const g = canvas.getContext('2d')!;
    const picture = g.createImageData(500, 340);
    for (let y = 0; y < 340; y++) for (let x = 0; x < 500; x++) {
      const v = 110 + 40 * Math.sin(x / 31 + y / 47) + 25 * Math.sin(y / 13 - x / 57) + (y > 190 ? -30 : 0);
      picture.data.set([v + 20, v, v + 10, 255], (y * 500 + x) * 4);
    }
    g.putImageData(picture, 0, 0);
    g.strokeStyle = g.fillStyle = 'rgba(255, 255, 255, 0.4)'; g.lineWidth = 22;
    g.beginPath(); g.arc(250, 170, 90, 0, 7); g.stroke();
    g.font = 'bold 70px sans-serif'; g.textAlign = 'center'; g.fillText('DEMO', 250, 195);
    let painted = 0;
    // Stands in for the AI, and paints everything it is asked to in one wrong colour.
    const painter = async (image: Float32Array, hole: Float32Array) => {
      const n = hole.length, out = new Float32Array(3 * n);
      for (let i = 0; i < n; i++) { if (hole[i]) painted++; for (let c = 0; c < 3; c++) out[c * n + i] = hole[i] ? 0 : image[c * n + i] * 255; }
      return out;
    };
    const cleaned = await removeMarked(canvas, [{ kind: 'box', from: { x: 110, y: 50 }, to: { x: 390, y: 290 } }], { mode: 'best', painter });
    const after = cleaned.getContext('2d')!.getImageData(0, 0, 500, 340).data;
    let same = 0, all = 0;
    for (let y = 50; y < 290; y++) for (let x = 110; x < 390; x++) {
      const i = (y * 500 + x) * 4;
      all++;
      if ([0, 1, 2].every((c) => Math.abs(after[i + c] - picture.data[i + c]) <= 8)) same++;
    }
    return { same: same / all, painted };
  });
  expect(got.painted).toBeGreaterThan(0);
  expect(got.same).toBeGreaterThan(0.75);
});
