import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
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

/** Tells the service worker which files make up the app, and gives each different set its own version. */
const listFiles: Plugin = {
  name: 'list-files',
  apply: 'build',
  writeBundle({ dir }) {
    const files = readdirSync(dir!, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
      .map((f) => `${f.parentPath}/${f.name}`.replaceAll('\\', '/').slice(dir!.length + 1)).filter((f) => f !== 'sw.js' && !f.startsWith('ai/')).sort();
    const code = readFileSync(`${dir}/sw.js`, 'utf8'), version = createHash('sha256').update(code);
    for (const f of files) version.update(f).update(readFileSync(`${dir}/${f}`));
    // Hosts often redirect index.html to the folder, and a redirected page can't be served again later.
    const app = { version: version.digest('hex').slice(0, 12), files: files.map((f) => (f === 'index.html' ? './' : f)) };
    writeFileSync(`${dir}/sw.js`, `self.APP=${JSON.stringify(app)};\n${code}`);
  },
};

export default defineConfig({
  plugins: [serveAi, listFiles],
  base: './',
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  build: {
    target: 'es2022',
    // The service worker needs a fixed name at the top, so that it covers the whole app.
    rollupOptions: { input: { app: 'index.html', sw: 'src/sw.ts' }, output: { entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js') } },
  },
  worker: { format: 'es' },
  // These let the AI use several processor cores where there is no graphics chip. The live site needs them too.
  server: { headers: ISOLATED },
  preview: { headers: ISOLATED },
  // One file at a time: some tests measure speed.
  test: { include: ['tests/unit/**/*.test.ts'], fileParallelism: false },
});
