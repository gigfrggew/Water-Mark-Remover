import { expect, test, type Page } from '@playwright/test';
import { hugePng, png } from '../fixtures/files';
import { button, markLogo, openPicture, picture, removeButton, stage } from './helpers';

const choose = (page: Page, name: string, buffer: Buffer) =>
  page.getByLabel(/Choose an image|Open another image/).setInputFiles({ name, mimeType: 'image/png', buffer });
const drag = async (page: Page) => {
  const b = (await stage(page).boundingBox())!, x = b.x + b.width / 2, y = b.y + b.height / 2;
  await page.mouse.move(x - 60, y - 60); await page.mouse.down(); await page.mouse.move(x + 5, y + 5, { steps: 3 }); await page.mouse.up();
};

test.describe('small phone', () => {
  test.use({ viewport: { width: 320, height: 568 } });
  for (const [what, name] of [['long unbroken', 'IMG_'.repeat(60) + '.png'], ['Arabic', 'صورة العطلة الصيفية على الشاطئ مع العائلة كلها.png'], ['emoji', '🏖️👨‍👩‍👧‍👦'.repeat(12) + '.png']]) {
    test(`a ${what} file name does not push anything off screen`, async ({ page }) => {
      await page.goto('/');
      await choose(page, name, picture.buffer);
      await expect(page.getByTitle(name)).toBeVisible();
      const open = (await page.locator('header label').boundingBox())!;
      expect(open.x + open.width).toBeLessThanOrEqual(320);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    });
  }
  test('the longest message and the question both fit', async ({ page }) => {
    await openPicture(page);
    await drag(page);
    await choose(page, 'huge.png', hugePng(10_000, 5_100));
    await button(page, 'Replace it').click();
    await expect(page.getByRole('alert')).toContainText('50 megapixels');
    await expect(removeButton(page)).toBeEnabled(); // the first picture and its mark survive
    const a = (await page.getByRole('alert').boundingBox())!;
    expect(a.x).toBeGreaterThanOrEqual(0);
    expect(a.x + a.width).toBeLessThanOrEqual(320);
  });
});

for (const [w, h] of [[1, 1], [2, 9000], [9000, 2]] as const) {
  test(`a ${w} x ${h} picture can be opened and marked without breaking`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/');
    await choose(page, 'odd.png', png(w, h, () => [200, 80, 20, 255]));
    await expect(stage(page)).toBeVisible();
    await drag(page);
    await removeButton(page).click();
    // The drag covers all of a 1 x 1 picture. The others keep enough to rebuild from.
    if (w * h === 1) await expect(page.getByRole('alert')).toContainText('whole picture');
    else await expect(page.getByRole('slider', { name: 'Compare before and after' })).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test('a 48 megapixel photo opens, cleans and saves', async ({ page }) => {
  await page.goto('/');
  await choose(page, 'big.png', hugePng(8000, 6000));
  await expect(stage(page)).toBeVisible({ timeout: 15_000 });
  await drag(page);
  await removeButton(page).click();
  await expect(page.getByRole('slider', { name: 'Compare before and after' })).toBeVisible({ timeout: 15_000 });
  const saved = page.waitForEvent('download');
  await button(page, 'Save image').click();
  expect((await saved).suggestedFilename()).toBe('big-clean.png');
});

test('text at double size stays reachable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPicture(page);
  await page.addStyleTag({ content: ':root{font-size:32px!important} button,.control,.hint,.size{font-size:28px!important}' });
  await markLogo(page);
  await expect(removeButton(page)).toBeInViewport({ ratio: 1 });
});
