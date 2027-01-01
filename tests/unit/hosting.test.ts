import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import config from '../../vite.config';

interface Rule { source: string; headers: { key: string; value: string }[] }
const { headers } = JSON.parse(readFileSync('vercel.json', 'utf8')) as { headers: Rule[] };
const sent = (path: string) => Object.fromEntries(headers.filter(({ source }) => new RegExp(`^${source}$`).test(path)).flatMap((rule) => rule.headers.map(({ key, value }) => [key, value])));

test('the live site sends the headers that the app is tested with', () => {
  const needed = (config as { preview: { headers: Record<string, string> } }).preview.headers;
  for (const path of ['/', '/assets/app-abc.js', '/ai/model-abc.bin', '/sw.js']) expect(sent(path)).toMatchObject(needed);
});
test('only files with their contents in the name are kept for long', () => {
  for (const path of ['/assets/app-abc.js', '/ai/model-abc.bin']) expect(sent(path)['Cache-Control']).toContain('immutable');
  for (const path of ['/', '/index.html', '/sw.js', '/ai/files.json', '/manifest.webmanifest']) expect(sent(path)['Cache-Control'] ?? '').not.toContain('immutable');
});
