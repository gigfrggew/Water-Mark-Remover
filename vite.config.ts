import { defineConfig } from 'vitest/config';

const ISOLATED = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };

export default defineConfig({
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
