import { defineConfig } from '@playwright/test';

// Uses the Chrome already installed on this computer, so no browser is downloaded.
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  workers: 2,
  timeout: 30_000,
  use: { channel: 'chrome', baseURL: 'http://localhost:5199', trace: 'retain-on-failure' },
  webServer: { command: 'npx vite --port 5199 --strictPort', url: 'http://localhost:5199', reuseExistingServer: true },
});
