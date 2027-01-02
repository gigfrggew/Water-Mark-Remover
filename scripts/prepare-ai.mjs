// Gets the AI ready to serve from public/ai/. Runs before dev and build, and does nothing when that is already done.
// The model comes from https://huggingface.co/othytenk/lama-int4-int8 (Apache 2.0).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const MODEL = {
  url: 'https://huggingface.co/othytenk/lama-int4-int8/resolve/main/lama_int4_int8_r4.onnx',
  sha256: '4e3b78a253eb4abf21896811c928ffa91214b916e5d6ced24cecdd7999b4aaa1',
  simplified: 'c5b2079b7dc8aeb129f1993cf384d403636483fb29f890b48c156a21c05518bb',
};
const PART = 8 * 1024 * 1024; // Well under the 25 MiB limit of the host, and small enough to retry cheaply.
const OUT = 'public/ai', ORT = 'node_modules/onnxruntime-web';
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
/** Tries a few times: a host builds the app on a new computer each time, and one lost connection should not stop an update. */
async function download(url, tries = 4) {
  try {
    const answer = await fetch(url);
    if (!answer.ok) throw new Error(`The model could not be downloaded: ${answer.status}`);
    return Buffer.from(await answer.arrayBuffer());
  } catch (error) {
    if (tries === 1) throw error;
    console.log(`The download failed (${error.cause?.code ?? error.message}). Trying again...`);
    await new Promise((done) => setTimeout(done, 3000));
    return download(url, tries - 1);
  }
}
const matches = (file, hash) => existsSync(file) && sha256(readFileSync(file)) === hash;

const library = JSON.parse(readFileSync(`${ORT}/package.json`, 'utf8')).version;
const version = sha256(`${library} ${MODEL.simplified} ${PART} 2`).slice(0, 12);
if (existsSync(`${OUT}/files-2.json`) && JSON.parse(readFileSync(`${OUT}/files-2.json`, 'utf8')).version === version) process.exit(0);

mkdirSync('models', { recursive: true });
const original = 'models/lama_int4_int8_r4.onnx', simple = 'models/lama-simple.onnx';
if (!matches(simple, MODEL.simplified)) {
  if (!matches(original, MODEL.sha256)) {
    console.log('Downloading the AI model (37 MB, once)...');
    writeFileSync(original, await download(MODEL.url));
    if (!matches(original, MODEL.sha256)) throw new Error('The downloaded model is not the expected file.');
  }
  console.log('Simplifying the AI model (half a minute, once)...');
  execFileSync(process.execPath, ['scripts/simplify-model.mjs', original, simple], { stdio: 'inherit' });
  if (!matches(simple, MODEL.simplified)) throw new Error('The simplified model is not the expected file.');
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
function split(name, data, gzip) {
  const parts = [];
  for (let at = 0; at < data.length; at += PART) {
    const part = data.subarray(at, at + PART), hash = sha256(part), file = `${name}-${hash.slice(0, 12)}.bin`;
    writeFileSync(`${OUT}/${file}`, part);
    parts.push({ file, size: part.length, sha256: hash });
  }
  return { gzip, parts };
}
const libraryFile = `ort-${library}.mjs`;
const libraryCode = readFileSync(`${ORT}/dist/ort.webgpu.bundle.min.mjs`);
writeFileSync(`${OUT}/${libraryFile}`, libraryCode);
const files = {
  version, library: { file: libraryFile, size: libraryCode.length, sha256: sha256(libraryCode) },
  engine: split('engine', gzipSync(readFileSync(`${ORT}/dist/ort-wasm-simd-threaded.asyncify.wasm`), { level: 9 }), true),
  model: split('model', readFileSync(simple), false),
};
writeFileSync(`${OUT}/files-2.json`, JSON.stringify(files, null, 2));
const total = files.library.size + [...files.engine.parts, ...files.model.parts].reduce((sum, p) => sum + p.size, 0);
console.log(`AI ready: ${(total / 1e6).toFixed(1)} MB in ${files.engine.parts.length + files.model.parts.length} parts`);
