import { expect, test } from '@playwright/test';
import { png } from '../fixtures/files';
import { busyPicture, openSite } from '../e2e/site';
import { button, markLogo, removeButton, saveAndRead, spot, stage } from '../e2e/helpers';

// The only test that uses the real AI. It is slow, so it runs on its own with `npm run test:ai`.
test.setTimeout(240_000);

test('the real AI carries stripes on through a mark', async ({ page }) => {
  // Diagonal stripes, with a grey block over them. The AI has to join each stripe up again.
  const stripe = (x: number, y: number) => ((x + y) % 80 < 40 ? [200, 60, 40, 255] : [40, 80, 160, 255]);
  await page.goto('/');
  await page.getByLabel('Choose an image').setInputFiles({
    name: 'stripes.png', mimeType: 'image/png',
    buffer: png(320, 200, (x, y) => (x >= 200 && x < 280 && y >= 130 && y < 170 ? [128, 128, 128, 255] : stripe(x, y))),
  });
  await expect(stage(page)).toBeVisible();
  const a = await spot(page, 197, 127), b = await spot(page, 283, 173);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByRole('radio', { name: 'AI' })).toBeChecked();
  await removeButton(page).click();
  await expect(button(page, 'Save image')).toBeVisible({ timeout: 200_000 });
  await expect(page.getByText(/^Repaired with AI in /)).toBeVisible();
  // (240, 155) lies in the middle of a blue stripe: 395 % 80 = 75.
  const { width, height, logo } = await saveAndRead(page);
  expect([width, height]).toEqual([320, 200]);
  expect(logo[2]).toBeGreaterThan(logo[0] + 60);
});

test('the real AI works with the connection gone', async ({ page, context }) => {
  const site = await openSite({ realAi: true });
  await page.goto(site.url);
  await button(page, 'Save for offline use (41 MB)').click();
  await expect(page.getByText('Ready for offline use')).toBeVisible({ timeout: 30_000 });
  await page.close();
  await site.stop();
  const later = await context.newPage();
  await later.goto(site.url);
  await later.getByLabel('Choose an image').setInputFiles(busyPicture);
  await expect(stage(later)).toBeVisible();
  await markLogo(later);
  await removeButton(later).click();
  await expect(later.getByText(/^Repaired with AI in /)).toBeVisible({ timeout: 200_000 });
});
