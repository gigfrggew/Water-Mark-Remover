// Fails the build when the first page load grows past the limit in the plan.
import { readdirSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const LIMIT_KB = 500;
const files = readdirSync('dist', { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
const total = files.reduce((sum, f) => sum + gzipSync(readFileSync(`${f.parentPath}/${f.name}`)).length, 0) / 1024;
console.log(`First load: ${total.toFixed(1)} KB compressed (limit ${LIMIT_KB} KB)`);
if (!files.length || total > LIMIT_KB) process.exit(1);
