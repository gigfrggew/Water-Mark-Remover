import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { button, markLogo, openPicture, removeButton, stage } from './helpers';

const sizes: [string, number, number][] = [
  ['small phone', 320, 568], ['android phone', 360, 740], ['iphone', 390, 844], ['large phone', 430, 932],
  ['tablet', 768, 1024], ['laptop', 1024, 768], ['desktop', 1440, 900],
];
const all = sizes.flatMap(([name, w, h]) => [[name, w, h], [`${name} turned`, h, w]] as [string, number, number][]);

/** Everything a person would notice as broken: sideways scroll, clipped or tiny controls, faint text. */
const problems = (page: Page, scrolls = false) => page.evaluate((scrolls) => {
  const found: string[] = [], W = innerWidth, H = innerHeight;
  if (document.documentElement.scrollWidth > W) found.push(`scrolls sideways: ${document.documentElement.scrollWidth} > ${W}`);
  if (!scrolls && document.documentElement.scrollHeight > H) found.push(`scrolls down: ${document.documentElement.scrollHeight} > ${H}`);
  const name = (e: Element) => (e.getAttribute('aria-label') || e.textContent || e.tagName).trim().slice(0, 30);
  for (const e of document.querySelectorAll<HTMLElement>('button, label.control, input[type=range]')) {
    const r = e.getBoundingClientRect();
    if (!r.width || !e.checkVisibility({ visibilityProperty: true })) continue;
    if (r.width < 44 || r.height < 44) found.push(`too small to tap: ${name(e)} ${r.width.toFixed(0)}x${r.height.toFixed(0)}`);
    if (r.left < 0 || r.right > W + 0.5 || !scrolls && (r.top < 0 || r.bottom > H + 0.5)) found.push(`off screen: ${name(e)}`);
    if (e.scrollWidth > e.clientWidth + 1 && e.tagName !== 'INPUT') found.push(`text cut off: ${name(e)}`);
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    if (top && !e.contains(top) && !top.contains(e)) found.push(`covered: ${name(e)} by ${name(top)}`);
  }
  // Contrast of every piece of visible text against the first solid colour behind it.
  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const rgba = (c: string) => { probe.clearRect(0, 0, 1, 1); probe.fillStyle = c; probe.fillRect(0, 0, 1, 1); return probe.getImageData(0, 0, 1, 1).data; };
  const light = (c: ArrayLike<number>) => [0, 1, 2].map((i) => c[i] / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const e = walk.currentNode.parentElement!;
    if (!walk.currentNode.textContent!.trim() || !e.checkVisibility({ visibilityProperty: true }) || e.closest('.sr-only, :disabled')) continue;
    let b: Element | null = e;
    while (b && rgba(getComputedStyle(b).backgroundColor)[3] < 255) b = b.parentElement;
    const f = light(rgba(getComputedStyle(e).color)), g = light(b ? rgba(getComputedStyle(b).backgroundColor) : [255, 255, 255]);
    const ratio = (Math.max(f, g) + 0.05) / (Math.min(f, g) + 0.05);
    if (ratio < 4.5) found.push(`faint text ${ratio.toFixed(1)}: ${name(e)}`);
  }
  return found;
}, scrolls);

for (const [name, width, height] of all) {
  test(`${name} ${width} x ${height} fits in every state`, async ({ browser, baseURL }) => {
    // Phones and tablets are also touch devices, where an extra Share button appears.
    const touchy = /phone|tablet/.test(name);
    const page = await browser.newPage({ baseURL, viewport: { width, height }, hasTouch: touchy, isMobile: touchy, colorScheme: width > height ? 'dark' : 'light' });
    await page.addInitScript(() => { navigator.canShare = () => true; });
    const check = async (state: string) => {
      // The home page is longer than the screen, but its main button must be on the first screen.
      const home = state.startsWith('start');
      if (home) {
        await page.evaluate(() => scrollTo(0, 0));
        await expect(page.locator('.copy .primary')).toBeInViewport({ ratio: 1 });
      }
      expect(await problems(page, home), state).toEqual([]);
      await page.screenshot({ path: `.shots/${width}x${height}-${state}.png` });
    };
    // The start screen at its fullest: a download that failed, and a way to install.
    await page.addInitScript(() => { (window as any).GestureEvent = Event; Cache.prototype.put = async () => { throw new Error('full'); }; });
    await page.goto('/');
    await expect(button(page, 'Save for offline use (41 MB)')).toBeVisible();
    await check('start');
    await button(page, 'Save for offline use (41 MB)').click();
    await expect(button(page, 'Try again')).toBeVisible({ timeout: 15_000 });
    await check('start-problem');
    await button(page, 'How to install').click();
    await expect(button(page, 'Got it')).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: `.shots/${width}x${height}-install.png` });
    await button(page, 'Got it').click();
    await openPicture(page);
    await page.getByRole('radio', { name: 'Brush' }).check({ force: true });
    await check('mark');
    if (height > width && width < 600) expect((await stage(page).boundingBox())!.height).toBeGreaterThan(height * 0.4);
    await page.keyboard.press('r');
    await markLogo(page);
    await removeButton(page).click();
    await expect(page.getByRole('slider', { name: 'Compare before and after' })).toBeVisible();
    await check('result');

    await page.goto('/');
    await page.getByLabel('Choose a photo or video').setInputFiles({ name: 'A rather long name for a holiday video.mp4', mimeType: '', buffer: readFileSync('tests/fixtures/video/moving.mp4') });
    await expect(page.getByLabel('Frame to mark')).toBeVisible();
    await page.getByRole('radio', { name: 'Brush' }).check({ force: true });
    await page.keyboard.press('r');
    const b = (await stage(page).boundingBox())!;
    await page.mouse.move(b.x + b.width / 2 - 20, b.y + b.height / 2 - 20); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2 + 20, b.y + b.height / 2 + 20); await page.mouse.up();
    await check('video-mark');
    await button(page, 'Remove from video').click();
    await expect(button(page, 'Save video')).toBeVisible();
    await check('video-result');
    await page.goto('/');
    await expect(page.getByText('% done')).toBeVisible();
    await check('start-unfinished');
    await page.close();
  });
}
