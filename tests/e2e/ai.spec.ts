import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { png } from '../fixtures/files';
import { button, markLogo, removeButton, saveAndRead, stage } from './helpers';

// These swap the AI's files in transit, which only works without the service worker. offline.spec.ts covers that.
test.use({ serviceWorkers: 'block' });

// A stand-in for the AI's files: tiny, instant, and it paints everything green. The app's own code is the real thing.
const busyPicture = { name: 'busy.png', mimeType: 'image/png', buffer: png(320, 200, (x, y) => [(x * 37 + y * 91) % 200, (x * y) % 200, (x * 13) % 200, 255]) };
const part = (file: string, body: Buffer) => ({ file, size: body.length, sha256: createHash('sha256').update(body).digest('hex') });

interface Behaviour { graphics?: 'broken' | 'wrong'; processor?: 'broken'; slow?: boolean }
const library = ({ graphics, processor, slow }: Behaviour) => `
  export const env = { wasm: {} };
  export class Tensor { constructor(type, data) { this.data = data; } async getData() { return this.data; } dispose() {} }
  export const InferenceSession = { async create(model, { executionProviders: [on] }) {
    if (new TextDecoder().decode(model) !== 'pretend model' || new TextDecoder().decode(env.wasm.wasmBinary) !== 'pretend engine') throw new Error('wrong files');
    if (on === 'webgpu' ? ${graphics === 'broken'} : ${processor === 'broken'}) throw new Error(on + ' is broken');
    return { async release() {}, async run({ image, mask }) {
      await new Promise((r) => setTimeout(r, ${slow ? 60_000 : 50}));
      const n = mask.data.length, wrong = on === 'webgpu' && ${graphics === 'wrong'};
      return { output: new Tensor('float32', image.data.map((v, i) => wrong ? 0 : mask.data[i % n] ? (Math.floor(i / n) === 1 ? 250 : 0) : v * 255)) };
    } };
  } };`;

async function standIn(page: Page, behaviour: Behaviour = {}) {
  const engine = gzipSync('pretend engine'), model = Buffer.from('pretend model'), code = Buffer.from(library(behaviour)), asked: string[] = [], state = { online: true, missing: '' };
  const files: Record<string, { body: Buffer | string; type: string }> = {
    'files-2.json': { type: 'application/json', body: JSON.stringify({ version: 't', library: part('ort.mjs', code), engine: { gzip: true, parts: [part('engine.bin', engine)] }, model: { gzip: false, parts: [part('model.bin', model)] } }) },
    'engine.bin': { type: 'application/octet-stream', body: engine }, 'model.bin': { type: 'application/octet-stream', body: model },
    'ort.mjs': { type: 'text/javascript', body: code },
  };
  await page.context().route('**/ai/*', (route) => {
    const name = route.request().url().split('/').at(-1)!;
    asked.push(name);
    return state.online && name !== state.missing ? route.fulfill({ contentType: files[name].type, body: files[name].body, headers: { 'Cross-Origin-Embedder-Policy': 'require-corp' } }) : route.abort();
  });
  await page.goto('/');
  await page.getByLabel('Choose an image').setInputFiles(busyPicture);
  await expect(stage(page)).toBeVisible();
  return { asked, state };
}
const green = [0, 250, 0, 255];

test('the AI repairs a busy picture, and says so', async ({ page }) => {
  await standIn(page);
  await expect(page.getByRole('radio', { name: 'AI' })).toBeChecked();
  await markLogo(page);
  await expect(page.getByText('First use downloads the AI once')).toBeVisible();
  await removeButton(page).click();
  await expect(page.getByText(/^Repaired with AI in /)).toBeVisible();
  expect(await saveAndRead(page)).toMatchObject({ width: 320, height: 200, logo: green });
});

test('the AI is downloaded once, and never before it is needed', async ({ page }) => {
  const { asked } = await standIn(page);
  await markLogo(page);
  expect(asked).toEqual([]);
  await removeButton(page).click();
  await expect(button(page, 'Save image')).toBeVisible();
  expect(asked).toContain('model.bin');
  await button(page, 'Back to marks').click();
  await expect(page.getByText('Everything in red will be removed')).toBeVisible();
  asked.length = 0;
  await removeButton(page).click();
  await expect(button(page, 'Save image')).toBeVisible();
  expect(asked).toEqual([]);
  await page.reload();
  await page.getByLabel('Choose an image').setInputFiles(busyPicture);
  await markLogo(page);
  await removeButton(page).click();
  await expect(page.getByText(/^Repaired with AI/)).toBeVisible();
  expect(asked).not.toContain('model.bin');
});

test('an AI that is on the device opens with the first mark, and only when it is wanted', async ({ page }) => {
  const { asked } = await standIn(page);
  await markLogo(page);
  await removeButton(page).click();
  await expect(page.getByText(/^Repaired with AI/)).toBeVisible();
  const again = async () => { await page.reload(); asked.length = 0; await page.getByLabel('Choose an image').setInputFiles(busyPicture); await expect(stage(page)).toBeVisible(); };
  await again();
  await page.getByRole('radio', { name: 'Fast' }).check({ force: true });
  await markLogo(page);
  await page.waitForTimeout(300);
  expect(page.workers()).toHaveLength(0);
  await again();
  expect(page.workers()).toHaveLength(0);
  await markLogo(page);
  await expect.poll(() => page.workers().length).toBe(1);
  await expect.poll(() => asked).toContain('ort.mjs'); // The import, which the service worker answers in the real app.
  await removeButton(page).click();
  await expect(page.getByText(/^Repaired with AI/)).toBeVisible();
  expect(page.workers()).toHaveLength(1);
  expect(asked).not.toContain('model.bin');
  expect(asked).not.toContain('engine.bin');
});

test('choosing Fast uses no AI at all', async ({ page }) => {
  const { asked } = await standIn(page);
  await markLogo(page);
  await page.getByRole('radio', { name: 'Fast' }).check({ force: true });
  await removeButton(page).click();
  await expect(page.getByText(/^Repaired in /)).toBeVisible();
  expect(asked).toEqual([]);
});

for (const how of ['button', 'Escape'] as const) {
  test(`a repair can be cancelled within a second by ${how}, and tried again`, async ({ page }) => {
    await standIn(page, { slow: true });
    await markLogo(page);
    await removeButton(page).click();
    await expect(page.getByText('AI is repairing', { exact: true })).toBeVisible();
    if (how === 'button') await button(page, 'Cancel').click(); else await page.keyboard.press('Escape');
    await expect(removeButton(page)).toBeEnabled({ timeout: 1000 });
    await expect(page.getByRole('alert')).toBeEmpty();
    await page.getByRole('radio', { name: 'Fast' }).check({ force: true });
    await removeButton(page).click();
    await expect(button(page, 'Save image')).toBeVisible();
  });
}

test('without a connection, Fast mode steps in and says why', async ({ page }) => {
  const { state } = await standIn(page);
  state.online = false;
  await markLogo(page);
  await removeButton(page).click();
  await expect(page.getByRole('alert')).toContainText("couldn't be downloaded");
  await expect(page.getByText(/^Repaired in Fast mode/)).toBeVisible();
  state.online = true;
  await button(page, 'Back to marks').click();
  await removeButton(page).click();
  await expect(page.getByText(/^Repaired with AI/)).toBeVisible();
});

test('a library that will not download is blamed on the connection, not the device', async ({ page }) => {
  const { state } = await standIn(page);
  state.missing = 'ort.mjs';
  await markLogo(page);
  await removeButton(page).click();
  await expect(page.getByRole('alert')).toContainText("couldn't be downloaded");
});

for (const graphics of ['broken', 'wrong'] as const) {
  test(`when the graphics chip is ${graphics}, the processor does the work`, async ({ page }) => {
    await standIn(page, { graphics });
    await markLogo(page);
    await removeButton(page).click();
    await expect(page.getByText(/^Repaired with AI/)).toBeVisible();
    expect((await saveAndRead(page)).logo).toEqual(green);
  });
}

test('when nothing can run the AI, Fast mode steps in and says why', async ({ page }) => {
  await standIn(page, { graphics: 'broken', processor: 'broken' });
  await markLogo(page);
  await removeButton(page).click();
  await expect(page.getByRole('alert')).toContainText("couldn't run on this device");
  await expect(button(page, 'Save image')).toBeEnabled();
});

test('a device with too little memory is only offered Fast mode', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'deviceMemory', { value: 2 }));
  const { asked } = await standIn(page);
  await markLogo(page);
  await expect(page.getByRole('radio', { name: 'AI' })).toHaveCount(0);
  await removeButton(page).click();
  await expect(page.getByText(/^Repaired in /)).toBeVisible();
  expect(asked).toEqual([]);
});
