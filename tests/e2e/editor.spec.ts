import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { button, markLogo, openPicture, picture, removeButton, saveAndRead, spot, stage } from './helpers';

const cleanSky = (px: number[]) => { expect(Math.abs(px[0] - 120)).toBeLessThan(6); expect(Math.abs(px[2] - 210)).toBeLessThan(6); };

test('open, mark, remove and save a full-size picture', async ({ page }) => {
  await openPicture(page);
  await expect(removeButton(page)).toBeDisabled();
  await expect(page.getByText('Mark the watermark first')).toBeVisible();
  await markLogo(page);
  await removeButton(page).click();
  const saved = await saveAndRead(page);
  expect(saved).toMatchObject({ name: 'holiday-clean.png', width: 320, height: 200 });
  cleanSky(saved.logo);
});

for (const how of ['drop', 'paste'] as const) {
  test(`a picture can be opened by ${how}`, async ({ page }) => {
    await page.goto('/');
    await page.evaluate(async ({ how, b64 }) => {
      // The app starts listening just after it first appears. No person is quicker than that, but a test is.
      await new Promise<void>((ready) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(ready))));
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), data = new DataTransfer();
      data.items.add(new File([bytes], 'a.png', { type: 'image/png' }));
      document.body.dispatchEvent(how === 'drop'
        ? new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data })
        : new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
    }, { how, b64: picture.buffer.toString('base64') });
    await expect(stage(page)).toBeVisible();
  });
}

test('undo and redo work by button and by keyboard', async ({ page }) => {
  await openPicture(page);
  await markLogo(page);
  await expect(removeButton(page)).toBeEnabled();
  await button(page, 'Undo').click();
  await expect(removeButton(page)).toBeDisabled();
  await button(page, 'Redo').click();
  await expect(removeButton(page)).toBeEnabled();
  await page.keyboard.press('Control+z');
  await expect(removeButton(page)).toBeDisabled();
  await page.keyboard.press('Control+y');
  await expect(removeButton(page)).toBeEnabled();
});

test('the brush cleans what it paints, and the eraser takes marks away', async ({ page }) => {
  await openPicture(page);
  await page.getByRole('radio', { name: 'Brush' }).check({ force: true });
  await page.getByLabel('Brush size').fill('60');
  const a = await spot(page, 200, 155), b = await spot(page, 280, 155);
  const stroke = async () => { await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 6 }); await page.mouse.up(); };
  await stroke();
  await page.keyboard.press('e');
  await page.getByLabel('Brush size').fill('120');
  await stroke();
  await removeButton(page).click();
  await expect(page.getByRole('alert')).toContainText('Nothing is marked');
  await page.keyboard.press('Control+z');
  await removeButton(page).click();
  cleanSky((await saveAndRead(page)).logo);
});

test('the whole job can be done with the keyboard alone', async ({ page }) => {
  await openPicture(page);
  await stage(page).focus();
  // The crosshair starts in the middle of the picture (160, 100) and moves 10 screen pixels at a time.
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  for (let i = 0; i < 11; i++) await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await removeButton(page).focus();
  await page.keyboard.press('Enter');
  cleanSky((await saveAndRead(page)).logo);
});

test('the result can be compared, sent back to marks, or cleaned again', async ({ page }) => {
  await openPicture(page);
  await markLogo(page);
  await removeButton(page).click();
  const slider = page.getByRole('slider', { name: 'Compare before and after' });
  await expect(slider).toBeVisible();
  const look = () => stage(page).screenshot();
  await slider.fill('0');
  const after = await look();
  await slider.fill('100');
  expect((await look()).equals(after)).toBe(false);
  await button(page, 'Back to marks').click();
  await expect(removeButton(page)).toBeEnabled(); // the marks are still there
  await removeButton(page).click();
  await button(page, 'Keep cleaning').click();
  await expect(removeButton(page)).toBeDisabled(); // a fresh start on the cleaned picture
});

test('unsaved work is not thrown away without asking', async ({ page }) => {
  await openPicture(page);
  await markLogo(page);
  const reopen = () => page.getByLabel('Open another image').setInputFiles({ ...picture, name: 'second.png' });
  await reopen();
  await button(page, 'Keep working').click();
  await expect(removeButton(page)).toBeEnabled();
  await reopen();
  await button(page, 'Replace it').click();
  await expect(removeButton(page)).toBeDisabled();
  await expect(page.getByText('second.png')).toBeVisible();
});

test('a bad file explains itself and keeps the current work', async ({ page }) => {
  await openPicture(page);
  await markLogo(page);
  await page.getByLabel('Open another image').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(page.getByRole('alert')).toContainText('JPG, PNG or WebP');
  await expect(removeButton(page)).toBeEnabled();
});

test('marking the whole picture explains why nothing can be done', async ({ page }) => {
  await openPicture(page);
  const a = await spot(page, -10, -10), b = await spot(page, 330, 210);
  await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y); await page.mouse.up();
  await removeButton(page).click();
  await expect(page.getByRole('alert')).toContainText('whole picture');
});

test.describe('touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  let session: CDPSession;
  test.beforeEach(async ({ page }) => { session = await page.context().newCDPSession(page); });
  const touch = (_: Page, type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number }[]) =>
    session.send('Input.dispatchTouchEvent', { type, touchPoints: points });

  test('one finger draws a mark', async ({ page }) => {
    await openPicture(page);
    const a = await spot(page, 194, 134), b = await spot(page, 286, 176);
    await touch(page, 'touchStart', [a]);
    await touch(page, 'touchMove', [{ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }]);
    await touch(page, 'touchMove', [b]);
    await touch(page, 'touchEnd', []);
    await removeButton(page).click();
    cleanSky((await saveAndRead(page)).logo);
  });

  test('pinching zooms and leaves no stray mark', async ({ page }) => {
    await openPicture(page);
    const before = await stage(page).screenshot(), c = await spot(page, 160, 100);
    await touch(page, 'touchStart', [{ x: c.x - 20, y: c.y }]);
    await touch(page, 'touchMove', [{ x: c.x - 30, y: c.y }]);
    await touch(page, 'touchStart', [{ x: c.x - 30, y: c.y }, { x: c.x + 30, y: c.y }]);
    await touch(page, 'touchMove', [{ x: c.x - 90, y: c.y }, { x: c.x + 90, y: c.y }]);
    await touch(page, 'touchEnd', [{ x: c.x + 90, y: c.y }]);
    await touch(page, 'touchMove', [{ x: c.x + 40, y: c.y + 40 }]); // the finger left behind must not draw
    await touch(page, 'touchEnd', []);
    await expect(removeButton(page)).toBeDisabled();
    expect((await stage(page).screenshot()).equals(before)).toBe(false);
  });
});

test('saved work is replaced without a warning, and changed work is not', async ({ page }) => {
  await openPicture(page);
  await markLogo(page);
  await removeButton(page).click();
  await saveAndRead(page);
  await button(page, 'Back to marks').click();
  const reopen = (name: string) => page.getByLabel('Open another image').setInputFiles({ ...picture, name });
  await reopen('second.png');
  await expect(page.getByText('second.png')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await markLogo(page);
  await removeButton(page).click();
  await saveAndRead(page);
  await button(page, 'Back to marks').click();
  await button(page, 'Undo').click();
  await button(page, 'Redo').click();
  await markLogo(page);
  await reopen('third.png');
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('the page says it is working before the work starts', async ({ page }) => {
  await openPicture(page);
  await markLogo(page);
  const said = await page.evaluate(() => new Promise<string[]>((resolve) => {
    const seen: string[] = [], look = () => { seen.push(document.querySelector('.remove')?.textContent ?? 'gone'); if (seen.at(-1) !== 'gone' && seen.length < 200) requestAnimationFrame(look); else resolve(seen); };
    (document.querySelector('.remove') as HTMLElement).click();
    requestAnimationFrame(look);
  }));
  expect(said).toContain('Removing…');
});

test('keyboard users keep their place when the controls change', async ({ page }) => {
  await openPicture(page);
  await markLogo(page);
  const place = () => page.evaluate(() => document.activeElement?.tagName);
  await removeButton(page).focus();
  await page.keyboard.press('Enter');
  await expect(button(page, 'Save image')).toBeFocused();
  await button(page, 'Back to marks').focus();
  await page.keyboard.press('Enter');
  await expect(removeButton(page)).toBeVisible();
  await expect.poll(place).not.toBe('BODY');
  await page.getByLabel('Open another image').focus();
  await page.getByLabel('Open another image').setInputFiles({ ...picture, name: 'second.png' });
  await button(page, 'Keep working').click();
  await expect(page.getByLabel('Open another image')).toBeFocused();
});

test('holding Enter does not start and finish a mark over and over', async ({ page }) => {
  await openPicture(page);
  await page.getByRole('radio', { name: 'Brush' }).check({ force: true });
  await stage(page).focus();
  await page.keyboard.down('Enter');
  for (let i = 0; i < 4; i++) await page.keyboard.down('Enter'); // a held key repeats
  await page.keyboard.up('Enter');
  await expect(removeButton(page)).toBeDisabled(); // one press only starts a mark
});

test('the picture stays sharp when the window moves to a different screen', async ({ page }) => {
  await openPicture(page);
  const session = await page.context().newCDPSession(page), { width, height } = page.viewportSize()!;
  const ratio = () => stage(page).evaluate((c: HTMLCanvasElement) => c.width / c.clientWidth);
  expect(await ratio()).toBeCloseTo(1, 1);
  await session.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
  await page.mouse.move(width / 2, height / 3); // this pretend screen change sends no event of its own
  await expect.poll(ratio).toBeCloseTo(2, 1);
});

test('touching or clicking the picture does not draw a keyboard frame around it', async ({ page }) => {
  await openPicture(page);
  const frame = () => stage(page).evaluate((c) => getComputedStyle(c).outlineStyle);
  await page.keyboard.press('Tab');
  await stage(page).focus();
  expect(await frame()).toBe('solid');
  await markLogo(page);
  expect(await frame()).toBe('none');
  await page.keyboard.press('ArrowLeft');
  expect(await frame()).toBe('solid');
});

test('the picture is redrawn after every change to it, by any route', async ({ page }) => {
  await openPicture(page);
  const seen = (x: number, y: number) => stage(page).evaluate((c: HTMLCanvasElement, [px, py]) =>
    [...c.getContext('2d')!.getImageData(Math.round(px * devicePixelRatio), Math.round(py * devicePixelRatio), 1, 1).data], [x, y]);
  const box = (await stage(page).boundingBox())!, at = await spot(page, 240, 155), logo = [at.x - box.x, at.y - box.y] as const;
  const clean = await seen(...logo);
  await markLogo(page);
  await expect.poll(() => seen(...logo)).not.toEqual(clean); // red film
  const marked = await seen(...logo);
  await page.mouse.move(box.x + 2, box.y + 2);
  await page.keyboard.press('Control+z');
  await expect.poll(() => seen(...logo)).toEqual(clean);
  await page.keyboard.press('Control+y');
  await expect.poll(() => seen(...logo)).toEqual(marked);
  await removeButton(page).click();
  const slider = page.getByRole('slider', { name: 'Compare before and after' });
  await slider.fill('100'); // all "before"
  await expect.poll(() => seen(...logo)).toEqual(clean);
  await slider.fill('0'); // all "after"
  await expect.poll(() => seen(...logo)).not.toEqual(clean);
  const corner = [box.width / 2 - 170, box.height / 2 - 110] as const, outside = await seen(...corner); // just off the picture
  await button(page, 'Zoom in').click();
  await expect.poll(() => seen(...corner)).not.toEqual(outside);
  await button(page, 'Back to marks').click();
  await button(page, 'Fit to screen').click();
  await expect.poll(() => seen(...logo)).toEqual(marked);
});
