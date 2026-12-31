import { expect, type Page } from '@playwright/test';
import { logoPicture } from '../fixtures/files';

export const picture = { name: 'holiday.png', mimeType: 'image/png', buffer: logoPicture() };
export const stage = (page: Page) => page.getByRole('application', { name: 'Picture' });
export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
export const removeButton = (page: Page) => button(page, 'Remove watermark');

export async function openPicture(page: Page) {
  await page.goto('/');
  await page.getByLabel('Choose an image').setInputFiles(picture);
  await expect(stage(page)).toBeVisible();
}

/** Screen position of a picture pixel. The 320 x 200 test picture is centred and never enlarged. */
export async function spot(page: Page, x: number, y: number) {
  const b = (await stage(page).boundingBox())!, scale = Math.min(1, (b.width - 32) / 320, (b.height - 32) / 200);
  return { x: b.x + b.width / 2 + (x - 160) * scale, y: b.y + b.height / 2 + (y - 100) * scale };
}

export async function markLogo(page: Page) {
  const a = await spot(page, 194, 134), b = await spot(page, 286, 176);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
}

/** Saves the result and reads the file back: its size, and how dark the old logo area still is. */
export async function saveAndRead(page: Page) {
  const [download] = await Promise.all([page.waitForEvent('download'), button(page, 'Save image').click()]);
  const chunks: Buffer[] = [];
  for await (const c of await download.createReadStream()) chunks.push(c as Buffer);
  const read = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d')!; g.drawImage(img, 0, 0);
    return { width: c.width, height: c.height, logo: [...g.getImageData(240, 155, 1, 1).data] };
  }, Buffer.concat(chunks).toString('base64'));
  return { name: download.suggestedFilename(), ...read };
}
