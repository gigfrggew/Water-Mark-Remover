import { expect, test as base, type Page } from '@playwright/test';
import { button, markLogo, removeButton, saveAndRead, stage } from './helpers';
import { busyPicture, openSite } from './site';

const test = base.extend<{ site: Awaited<ReturnType<typeof openSite>> }>({
  site: async ({}, use) => { const site = await openSite(); await use(site); await site.stop(); },
});
const save = (page: Page) => button(page, 'Save for offline use (41 MB)');
const ready = (page: Page) => page.getByText('Ready for offline use');
async function repair(page: Page) {
  await page.getByLabel('Choose an image').setInputFiles(busyPicture);
  await expect(stage(page)).toBeVisible();
  await markLogo(page);
  await removeButton(page).click();
}

test('saved ahead of time, the app opens and repairs with the connection gone', async ({ page, site, context }) => {
  await page.goto(site.url);
  await save(page).click();
  await expect(ready(page)).toBeVisible();
  await page.close();
  await site.stop();
  const later = await context.newPage();
  await later.goto(site.url);
  await expect(ready(later)).toBeVisible();
  await repair(later);
  await expect(later.getByText(/^Repaired with AI/)).toBeVisible();
  expect(await saveAndRead(later)).toMatchObject({ width: 320, height: 200, logo: [0, 250, 0, 255] });
  await site.start();
});

test('using the AI once is enough to be ready', async ({ page, site }) => {
  await page.goto(site.url);
  await expect(save(page)).toBeVisible();
  await repair(page);
  await expect(page.getByText(/^Repaired with AI/)).toBeVisible();
  await button(page, 'Save image').click();
  await page.goto('about:blank');
  await site.stop();
  await page.goto(site.url);
  await expect(ready(page)).toBeVisible();
  await site.start();
});

test('without the AI on the device, the app still opens offline and Fast mode works', async ({ page, site }) => {
  await page.goto(site.url);
  await expect(save(page)).toBeVisible(); // appears once the app itself is kept
  await site.stop();
  await page.reload();
  await expect(ready(page)).toHaveCount(0);
  await save(page).click();
  await expect(page.getByText("The download didn't finish")).toBeVisible();
  await repair(page);
  await expect(page.getByText(/^Repaired in Fast mode/)).toBeVisible();
  await site.start();
});

test('a broken download says so, and trying again fetches only what is missing', async ({ page, site }) => {
  const mend = site.swap('/ai/model-1.bin', Buffer.alloc(3000, 9)); // the right size, but damaged
  await page.goto(site.url);
  await save(page).click();
  await expect(page.getByText("The download didn't finish")).toBeVisible();
  await expect(ready(page)).toHaveCount(0);
  mend();
  site.asked.length = 0;
  await button(page, 'Try again').click();
  await expect(ready(page)).toBeVisible();
  expect(site.asked.filter((path) => path.endsWith('.bin'))).toEqual(['/ai/model-1.bin']);
});

test('a device without enough space gets a clear message', async ({ page, site }) => {
  await page.addInitScript(() => { Cache.prototype.put = async () => { throw new DOMException('full', 'QuotaExceededError'); }; });
  await page.goto(site.url);
  await save(page).click();
  await expect(page.getByText("There isn't enough free space")).toBeVisible();
  await expect(button(page, 'Try again')).toBeVisible();
});

test('saving for offline can be cancelled', async ({ page, site }) => {
  await page.addInitScript(() => { const real = fetch; window.fetch = async (...a) => { if (String(a[0]).endsWith('.bin')) await new Promise((r) => setTimeout(r, 1500)); return real(...a); }; });
  await page.goto(site.url);
  await save(page).click();
  await expect(page.getByText(/^Saving for offline use, \d+%/)).toBeVisible();
  await button(page, 'Cancel').click();
  await expect(save(page)).toBeVisible();
});

test('a new version is offered on the start screen and loads when accepted', async ({ page, site }) => {
  await page.goto(site.url);
  await expect(save(page)).toBeVisible();
  site.release();
  await page.reload();
  await expect(page.getByText('A new version is ready')).toBeVisible();
  await page.reload(); // not accepted yet, so the old version stays
  await expect(page.getByText('A new version is ready')).toBeVisible();
  await expect(page).toHaveTitle('Watermark Remover');
  await button(page, 'Update now').click();
  await expect(page).toHaveTitle('Watermark Remover 2');
  await expect(page.getByText('A new version is ready')).toHaveCount(0);
});

test('a new version never interrupts work, also when another tab accepts it', async ({ page, site, context }) => {
  await page.goto(site.url);
  await expect(save(page)).toBeVisible();
  await page.getByLabel('Choose an image').setInputFiles(busyPicture);
  await markLogo(page);
  site.release();
  const other = await context.newPage();
  await other.goto(site.url);
  await button(other, 'Update now').click();
  await expect(other).toHaveTitle('Watermark Remover 2');
  await expect(page).toHaveTitle('Watermark Remover');
  await expect(page.getByText('A new version is ready')).toHaveCount(0);
  // The old tab's own files must still be there, even if the host no longer has them.
  const old = site.asked.find((path) => path.includes('lama-worker'))!;
  site.swap(old, null);
  await removeButton(page).click();
  await expect(page.getByText(/^Repaired with AI/)).toBeVisible();
});

test('the browser finds nothing that stops the app from being installed', async ({ page, site }) => {
  await page.goto(site.url);
  await expect(save(page)).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  expect((await cdp.send('Page.getAppManifest')).errors).toEqual([]);
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  // Test browsers run in a private window, where installing is always off.
  expect(installabilityErrors.map((e) => e.errorId).filter((id) => id !== 'in-incognito')).toEqual([]);
});

test('the install button asks the browser once, then goes away', async ({ page, site }) => {
  await page.goto(site.url);
  await expect(save(page)).toBeVisible();
  await page.evaluate(() => {
    (window as any).asked = 0;
    dispatchEvent(Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: async () => { (window as any).asked++; } }));
  });
  await button(page, 'Install app').click();
  await expect(button(page, 'Install app')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).asked)).toBe(1);
});

for (const [device, touch, step] of [['an iPhone', 5, 'Add to Home Screen'], ['Safari on a Mac', 0, 'Add to Dock']] as const) {
  test(`${device} gets the steps to install`, async ({ page, site }) => {
    await page.addInitScript((points) => { (window as any).GestureEvent = Event; Object.defineProperty(navigator, 'maxTouchPoints', { value: points }); }, touch);
    await page.goto(site.url);
    await button(page, 'How to install').click();
    await expect(page.getByRole('dialog')).toContainText(step);
    await button(page, 'Got it').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
}

test('an installed app does not offer to be installed', async ({ page, site }) => {
  await page.addInitScript(() => { (window as any).GestureEvent = Event; (navigator as any).standalone = true; });
  await page.goto(site.url);
  await expect(save(page)).toBeVisible();
  await expect(button(page, 'How to install')).toHaveCount(0);
});
