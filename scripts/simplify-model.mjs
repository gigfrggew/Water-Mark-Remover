// Makes the LaMa model quicker to load without changing what it computes.
// Most of its 16,677 steps only work out fixed numbers (shapes, wave tables) that never change for a
// 512 x 512 picture. This has ONNX Runtime work them out once, here, and stores the answers instead.
// Usage: node scripts/simplify-model.mjs <original.onnx> <simplified.onnx>
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import * as ort from 'onnxruntime-web';

const [, , source, target] = process.argv;
const text = new TextDecoder();

/** Walks the fields of a protobuf message: [field number, number or bytes, the field exactly as stored]. */
function* fields(b) {
  let p = 0;
  const varint = () => { let v = 0, m = 1, c; do { c = b[p++]; v += (c & 127) * m; m *= 128; } while (c & 128); return v; };
  while (p < b.length) {
    const start = p, key = varint(), wire = key & 7;
    let value;
    if (wire === 0) value = varint();
    else {
      const length = wire === 2 ? varint() : wire === 5 ? 4 : 8;
      value = b.subarray(p, p + length);
      p += length;
    }
    yield [key >>> 3, value, b.subarray(start, p)];
  }
}
const varint = (v) => { const out = []; while (v > 127) { out.push((v % 128) | 128); v = Math.floor(v / 128); } out.push(v); return Buffer.from(out); };
const number = (field, v) => Buffer.concat([varint(field * 8), varint(v)]);
const bytes = (field, v) => { const b = Buffer.from(v); return Buffer.concat([varint(field * 8 + 2), varint(b.length), b]); };

const model = [...fields(readFileSync(source))];
const graph = [...fields(model.find(([f]) => f === 7)[1])];
const GRAPH = { node: 1, initializer: 5, output: 12, valueInfo: 13 };

const nodes = graph.filter(([f]) => f === GRAPH.node).map(([, body, raw]) => {
  const node = { raw, inputs: [], outputs: [], type: '' };
  for (const [f, v] of fields(body)) {
    if (f === 1) node.inputs.push(text.decode(v));
    if (f === 2) node.outputs.push(text.decode(v));
    if (f === 4) node.type = text.decode(v);
  }
  return node;
});
const stored = new Map(graph.filter(([f]) => f === GRAPH.initializer).map(([, body, raw]) => [text.decode([...fields(body)].find(([f]) => f === 8)[1]), raw]));

// A step is fixed when everything it reads is fixed. Shapes are always fixed, because the picture size is.
// The compressed weights stay as they are: storing them unpacked would make the file five times larger.
const fixed = new Set(stored.keys());
const live = nodes.filter((n) => {
  if (n.type === 'DequantizeLinear' || !(n.type === 'Shape' || n.inputs.every((i) => !i || fixed.has(i)))) return true;
  n.outputs.forEach((o) => fixed.add(o));
  return false;
});
const read = new Set(live.flatMap((n) => n.inputs));
const wanted = [...read].filter((i) => fixed.has(i) && !stored.has(i));
console.log(`${nodes.length} steps: ${live.length} depend on the picture, ${wanted.length} fixed values to store`);

const TYPES = { float32: 1, uint8: 2, int8: 3, int32: 6, int64: 7, bool: 9, float16: 10 };
const assemble = (graphFields) => Buffer.concat(model.map(([f, , raw]) => (f === 7 ? bytes(7, Buffer.concat(graphFields)) : raw)));

const asking = assemble([...graph.map(([, , raw]) => raw), ...wanted.map((name) => bytes(GRAPH.output, bytes(1, name)))]);
const session = await ort.InferenceSession.create(asking, { graphOptimizationLevel: 'disabled', logSeverityLevel: 3 });
const answers = await session.run({
  image: new ort.Tensor('float32', new Float32Array(3 * 512 * 512), [1, 3, 512, 512]),
  mask: new ort.Tensor('float32', new Float32Array(512 * 512), [1, 1, 512, 512]),
}, wanted);

// Many values are the same table over and over. Keep one copy of each.
const copies = new Map(), renamed = new Map(), added = [];
for (const name of wanted) {
  const { type, dims, data } = answers[name];
  if (!TYPES[type]) throw new Error(`${name} has a type this script can't store: ${type}`);
  const raw = Buffer.from(data.buffer, data.byteOffset, data.byteLength), key = `${type} ${dims} ${createHash('sha256').update(raw).digest('hex')}`;
  if (!copies.has(key)) {
    copies.set(key, name);
    added.push(bytes(GRAPH.initializer, Buffer.concat([...dims.map((d) => number(1, d)), number(2, TYPES[type]), bytes(8, name), bytes(9, raw)])));
  }
  renamed.set(name, copies.get(key));
}
const pointed = live.map((n) => bytes(GRAPH.node, Buffer.concat([...fields(n.raw.subarray(headerLength(n.raw)))].map(([f, v, raw]) => (f === 1 && renamed.has(text.decode(v)) ? bytes(1, renamed.get(text.decode(v))) : raw)))));
function headerLength(raw) { let p = 0; while (raw[p++] & 128); while (raw[p++] & 128); return p; }

const kept = [...stored].filter(([name]) => read.has(name)).map(([, raw]) => raw);
const rest = graph.filter(([f]) => ![GRAPH.node, GRAPH.initializer, GRAPH.valueInfo].includes(f)).map(([, , raw]) => raw);
const out = assemble([...pointed, ...kept, ...added, ...rest]);
writeFileSync(target, out);
console.log(`stored ${added.length} values; ${(out.length / 1e6).toFixed(1)} MB; SHA-256 ${createHash('sha256').update(out).digest('hex')}`);
process.exit(0);
