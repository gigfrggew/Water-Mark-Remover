import { defineConfig } from '@playwright/test';

// Uses the Chrome already installed on this computer, so no browser is downloaded.
// "modules" loads single source files; "app" tests the built site that people will actually get.
const DEV = 'http://localhost:5199', BUILT = 'http://localhost:5198';

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  workers: 2,
  timeout: 30_000,
  use: { channel: 'chrome' },
  projects: [
    { name: 'modules', testMatch: ['image.spec.ts', 'video.spec.ts'], use: { baseURL: DEV } },
    { name: 'app', testMatch: ['home.spec.ts', 'editor.spec.ts', 'layout.spec.ts', 'worst-case.spec.ts', 'ai.spec.ts', 'offline.spec.ts', 'video-app.spec.ts'], use: { baseURL: BUILT } },
    // Slow, and needs the real AI from `npm run build`, so it only runs when asked for: npm run test:ai
    { name: 'real-ai', testDir: 'tests/ai', use: { baseURL: BUILT } },
  ],
  webServer: [
    { command: 'npx vite --port 5199 --strictPort', url: DEV, reuseExistingServer: true },
    { command: 'npx vite build && npx vite preview --port 5198 --strictPort', url: BUILT, reuseExistingServer: true },
  ],
});
