import { defineConfig, type Plugin } from 'vitest/config';

const ISOLATED = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };

/** While developing, Vite marks the AI library's address with "?import" and then refuses to serve it. This takes the mark off. */
const serveAi: Plugin = {
  name: 'serve-ai',
  configureServer: ({ middlewares }) => {
    middlewares.use((request, _, next) => {
      if (request.url?.startsWith('/ai/')) request.url = request.url.split('?')[0];
      next();
    });
  },
};

export default defineConfig({
  plugins: [serveAi],
  base: './',
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  build: { target: 'es2022' },
  worker: { format: 'es' },
  // These let the AI use several processor cores where there is no graphics chip. The live site needs them too.
  server: { headers: ISOLATED },
  preview: { headers: ISOLATED },
  // One file at a time: some tests measure speed.
  test: { include: ['tests/unit/**/*.test.ts'], fileParallelism: false },
});
