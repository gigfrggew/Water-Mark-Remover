import { expect, test } from '@playwright/test';
import { button, picture, stage } from './helpers';

test('the examples on the home page work', async ({ page }) => {
  await page.goto('/');
  await button(page, 'Remove this date').click();
  await expect(page.locator('.wipe')).toHaveCSS('clip-path', 'inset(0px 0px 0px 100%)');
  await button(page, 'Put it back').click();
  await expect(button(page, 'Remove this date')).toBeVisible();
  await button(page, 'Show after').click();
  await expect(page.locator('.old')).toHaveCSS('opacity', '0');
  const slide = page.getByRole('slider', { name: 'Slide between before and after' }), box = (await slide.boundingBox())!;
  await slide.scrollIntoViewIfNeeded();
  await slide.click({ position: { x: box.width * 0.2, y: 40 } });
  expect(Number(await slide.inputValue())).toBeLessThan(25);
});

test('the button at the bottom of the page opens a picture too', async ({ page }) => {
  await page.goto('/');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('footer').getByRole('button').click()]);
  await chooser.setFiles(picture);
  await expect(stage(page)).toBeInViewport({ ratio: 1 });
});

test('a first visit stays light and does not fetch the AI or the video tools', async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL, viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const sizes: Record<string, number> = {};
  page.on('response', async (r) => { sizes[new URL(r.url()).pathname] = (await r.body().catch(() => Buffer.alloc(0))).length; });
  await page.goto('/', { waitUntil: 'networkidle' });
  expect(Object.keys(sizes).filter((path) => /^\/ai\/|\/(open|video)-/.test(path))).toEqual([]);
  expect(Object.values(sizes).reduce((a, b) => a + b, 0)).toBeLessThan(350_000); // before compression
  await page.close();
});
