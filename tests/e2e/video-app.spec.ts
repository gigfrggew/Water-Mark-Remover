import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { button, picture, removeButton, stage } from './helpers';
import { openSite } from './site';

const clip = (name: string) => ({ name, mimeType: '', buffer: readFileSync(`tests/fixtures/video/${name}`) });
async function openClip(page: Page, name = 'still.mp4') {
  await page.getByLabel(/Choose an image or video|Open another image or video/).setInputFiles(clip(name));
  await expect(page.getByLabel('Frame to mark')).toBeVisible();
}
/** The clips are 320 x 180, centred, with the mark at x 200-280, y 120-150. */
async function markClip(page: Page) {
  const b = (await stage(page).boundingBox())!, scale = Math.min(1, (b.width - 32) / 320, (b.height - 32) / 180);
  const at = (x: number, y: number) => [b.x + b.width / 2 + (x - 160) * scale, b.y + b.height / 2 + (y - 90) * scale] as const;
  await page.mouse.move(...at(194, 114)); await page.mouse.down(); await page.mouse.move(...at(286, 156), { steps: 4 }); await page.mouse.up();
}
const whole = (page: Page) => button(page, 'Remove from video');
/** The brightness in the middle of the mark, as the player shows it. */
const shownMark = (page: Page) => page.locator('video').evaluate(async (v: HTMLVideoElement) => {
  while (v.readyState < 2) await new Promise((r) => setTimeout(r, 20));
  const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
  const g = c.getContext('2d')!; g.drawImage(v, 0, 0);
  return Math.min(...[...g.getImageData(240, 135, 1, 1).data].slice(0, 3));
});

test('a video goes from open to saved, with a preview on the way', async ({ page }) => {
  await page.goto('/');
  await openClip(page);
  await expect(whole(page)).toBeDisabled();
  await markClip(page);
  await button(page, 'Preview').click();
  await expect(page.locator('.note', { hasText: /^Preview of 3 s made/ })).toBeVisible();
  expect(await shownMark(page)).toBeLessThan(190);
  await page.getByRole('radio', { name: 'Before' }).check({ force: true });
  await expect.poll(() => shownMark(page)).toBeGreaterThan(225);
  await button(page, 'Remove from whole video').click();
  await expect(page.locator('.note', { hasText: /^Done in / })).toBeVisible();
  const [saved] = await Promise.all([page.waitForEvent('download'), button(page, 'Save video').click()]);
  expect(saved.suggestedFilename()).toBe('still-clean.mp4');
  const chunks: Buffer[] = [];
  for await (const c of await saved.createReadStream()) chunks.push(c as Buffer);
  const file = Buffer.concat(chunks);
  expect(file.length).toBeGreaterThan(10_000);
  expect(file.subarray(4, 8).toString()).toBe('ftyp');
  await page.reload();
  await expect(page.getByLabel('Choose an image or video')).toBeAttached();
  await expect(page.getByText('% done')).toHaveCount(0); // saved, so nothing is unfinished
});

/** Makes each frame slow, so there is time to stop halfway. */
const slowly = (page: Page) => page.addInitScript(() => {
  const real = VideoEncoder.prototype.encode;
  let n = 0;
  VideoEncoder.prototype.encode = function (...a) { n++; const until = performance.now() + ((window as any).fast ? 0 : 40); while (performance.now() < until); return real.apply(this, a); };
});

test('work can be stopped and continued, also after closing the tab', async ({ page, context }) => {
  await slowly(page);
  await page.goto('/');
  await openClip(page);
  await markClip(page);
  await whole(page).click();
  await expect(page.getByText(/^Working, (6[89]|7\d|8\d)%/)).toBeVisible({ timeout: 15_000 });
  await button(page, 'Stop').click();
  await expect(page.getByText('Your progress is saved')).toBeVisible();
  const go = page.getByRole('button', { name: /^Continue from \d+%/ });
  await expect(go).toBeEnabled();
  const share = (await go.textContent())!.match(/\d+%/)![0];
  // Other marks would make a different video, so then it starts again from nothing.
  await page.keyboard.press('Control+z');
  await expect(whole(page)).toBeVisible();
  await page.close({ runBeforeUnload: false });

  const later = await context.newPage();
  await later.goto('/');
  await expect(later.getByText(`still.mp4 is ${share} done`)).toBeVisible();
  await button(later, 'Continue').click();
  await expect(later.getByLabel('Frame to mark')).toBeVisible();
  await later.getByRole('button', { name: `Continue from ${share}` }).click();
  await expect(later.locator('.note', { hasText: /^Done in / })).toBeVisible();
  expect(await shownMark(later)).toBeLessThan(190);
});

test('an unfinished video can be thrown away', async ({ page }) => {
  await slowly(page);
  await page.goto('/');
  await openClip(page);
  await markClip(page);
  await whole(page).click();
  await expect(page.getByText(/^Working, [1-9]/)).toBeVisible();
  await button(page, 'Stop').click();
  await expect(page.getByText('Your progress is saved')).toBeVisible();
  await page.goto('/');
  await button(page, 'Discard').click();
  await page.reload();
  await expect(page.getByLabel('Choose an image or video')).toBeAttached();
  await expect(page.getByText('% done')).toHaveCount(0);
});

test('a second tab can neither discard nor continue a video that is being worked on', async ({ page, context }) => {
  await slowly(page);
  await page.goto('/');
  await openClip(page);
  await markClip(page);
  await whole(page).click();
  await expect(page.getByText(/^Working, [1-9]/)).toBeVisible();
  const second = await context.newPage();
  await second.goto('/');
  await button(second, 'Discard').click();
  await expect(second.getByRole('alert')).toContainText('Another tab is working');
  await page.bringToFront();
  await expect(page.locator('.note', { hasText: /^Done in / })).toBeVisible({ timeout: 15_000 });
});

test('the slider shows other frames to mark on', async ({ page }) => {
  await page.goto('/');
  await openClip(page, 'scenes.mp4');
  const colour = () => stage(page).evaluate((c: HTMLCanvasElement) => [...c.getContext('2d')!.getImageData(c.width / 2 - 60, c.height / 2 - 40, 1, 1).data]);
  const first = await colour();
  await page.getByLabel('Frame to mark').fill('1.5');
  await expect.poll(colour).not.toEqual(first);
  const [, , blue] = await colour();
  expect(blue).toBeGreaterThan(120);
});

test('undo goes back from the result to the marks', async ({ page }) => {
  await page.goto('/');
  await openClip(page, 'moving.mp4');
  await markClip(page);
  await button(page, 'Preview').click();
  await expect(page.locator('video')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(whole(page)).toBeEnabled();
  await page.keyboard.press('Control+z');
  await expect(whole(page)).toBeDisabled();
});

test('pictures still work after a video, and the other way round', async ({ page }) => {
  await page.goto('/');
  await openClip(page);
  await page.getByLabel('Open another image or video').setInputFiles(picture);
  await expect(removeButton(page)).toBeVisible();
  await openClip(page);
  await expect(whole(page)).toBeVisible();
});

test('a video that is too long says what the limit is, and keeps the current work', async ({ page }) => {
  await page.goto('/');
  await openClip(page);
  await page.getByLabel('Open another image or video').setInputFiles(clip('long.mp4'));
  await expect(page.getByRole('alert')).toContainText('2 minutes');
  await expect(whole(page)).toBeVisible();
});

test('a browser without the video tools says so, and still opens pictures', async ({ page }) => {
  await page.addInitScript(() => { delete (window as any).VideoEncoder; });
  await page.goto('/');
  await page.getByLabel('Choose an image or video').setInputFiles(clip('still.mp4'));
  await expect(page.getByRole('alert')).toContainText("can't edit videos");
  await page.getByLabel('Choose an image or video').setInputFiles(picture);
  await expect(removeButton(page)).toBeVisible();
});

test('videos work with the connection gone', async ({ page }) => {
  const site = await openSite();
  await page.goto(site.url);
  await expect(button(page, 'Save for offline use (41 MB)')).toBeVisible();
  await site.stop();
  await page.reload();
  await openClip(page, 'moving.mp4');
  await markClip(page);
  await whole(page).click();
  await expect(page.locator('.note', { hasText: /^Done in / })).toBeVisible();
});
