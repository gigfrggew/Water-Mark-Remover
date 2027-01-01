// Draws the app icons from public/icon.svg, using the installed Chrome. Run it by hand after changing that file:
// node scripts/make-icons.mjs
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const svg = readFileSync('public/icon.svg', 'utf8');
/** Android cuts icons into circles and Apple rounds them itself, so those two fill the whole square. */
const full = (size) => svg.replace('rx="6" ', '').replace(/(<path.*)<\/svg>/, `<g transform="translate(16 16) scale(${size}) translate(-16 -16)">$1</g></svg>`);
const icons = { 'icon-192': [192, svg], 'icon-512': [512, svg], 'icon-maskable-512': [512, full(0.9)], 'apple-touch-icon': [180, full(1)] };

const browser = await chromium.launch({ channel: 'chrome' });
for (const [name, [size, picture]] of Object.entries(icons)) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>${picture}`);
  await page.screenshot({ path: `public/${name}.png`, omitBackground: true });
}
await browser.close();
