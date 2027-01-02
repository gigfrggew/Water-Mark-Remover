// Makes the LaMa model quicker to load, and able to work on any size, without changing what it computes.
// Most of its 16,677 steps only work out fixed numbers that never change. This has ONNX Runtime work them
// out once, here, and stores the answers instead. What changes with the size of the picture becomes an input
// of the model: src/engine/waves.js makes it, and every value is checked here against the original model.
// Usage: node scripts/simplify-model.mjs <original.onnx> <simplified.onnx>
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import * as ort from 'onnxruntime-web';
import { waves } from '../src/engine/waves.js';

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
const GRAPH = { node: 1, initializer: 5, input: 11, output: 12, valueInfo: 13 };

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

// Two shapes were written down for 512 x 512 only. They go by the name of what replaces them.
const renamed = new Map(), SIZE = 512;
for (const [, body] of graph.filter(([f]) => f === GRAPH.initializer)) {
  const { 8: name, 9: raw } = Object.fromEntries([...fields(body)].filter(([f]) => f === 8 || f === 9));
  for (const [wave, { data }] of Object.entries(waves(SIZE, SIZE))) {
    if (data instanceof BigInt64Array && data.length === 4 && raw?.length === 32 && Buffer.from(data.buffer).equals(raw)) renamed.set(text.decode(name), wave);
  }
}
for (const name of renamed.keys()) stored.delete(name);

// A step is fixed when everything it reads is fixed. Shapes are fixed too, for one size of picture.
// The compressed weights stay as they are: storing them unpacked would make the file five times larger.
const fixed = new Set(stored.keys());
const live = nodes.filter((n) => {
  if (n.type === 'DequantizeLinear' || !(n.type === 'Shape' || n.inputs.every((i) => !i || fixed.has(i)))) return true;
  n.outputs.forEach((o) => fixed.add(o));
  return false;
});
const read = new Set(live.flatMap((n) => n.inputs));
const wanted = [...read].filter((i) => fixed.has(i) && !stored.has(i) && !renamed.has(i));
console.log(`${nodes.length} steps: ${live.length} depend on the picture, ${wanted.length} fixed values to store`);

const TYPES = { float32: 1, uint8: 2, int8: 3, int32: 6, int64: 7, bool: 9, float16: 10 };
const assemble = (graphFields) => Buffer.concat(model.map(([f, , raw]) => (f === 7 ? bytes(7, Buffer.concat(graphFields)) : raw)));
/** An input or output: its name, its type, and its sizes, where a letter is a size that can change. */
const port = (field, name, type, dims) => bytes(field, Buffer.concat([bytes(1, name), bytes(2, bytes(1, Buffer.concat([
  number(1, TYPES[type]), bytes(2, Buffer.concat(dims.map((d) => bytes(1, typeof d === 'number' ? number(1, d) : bytes(2, d))))),
])))]));
const ports = (height, width) => [
  port(GRAPH.input, 'image', 'float32', [1, 3, 'H', 'W']), port(GRAPH.input, 'mask', 'float32', [1, 1, 'H', 'W']),
  ...Object.entries(waves(height, width)).map(([name, { dims, data }]) => port(GRAPH.input, name, data instanceof Float32Array ? 'float32' : 'int64', dims.map((d, i) => (data instanceof Float32Array ? `${name}${i}` : d)))),
  port(GRAPH.output, 'output', 'float32', [1, 3, 'H', 'W']),
];
function headerLength(raw) { let p = 0; while (raw[p++] & 128); while (raw[p++] & 128); return p; }
const pointed = (raw) => bytes(GRAPH.node, Buffer.concat([...fields(raw.subarray(headerLength(raw)))].map(([f, v, r]) => (f === 1 && renamed.has(text.decode(v)) ? bytes(1, renamed.get(text.decode(v))) : r))));
const rest = graph.filter(([f]) => ![GRAPH.node, GRAPH.initializer, GRAPH.input, GRAPH.output, GRAPH.valueInfo].includes(f)).map(([, , raw]) => raw);

// Two small sizes that differ both ways are enough to tell what depends on the size, and quick to work out.
const SIZES = [[64, 128], [128, 64]];
const asking = assemble([...nodes.map((n) => pointed(n.raw)), ...stored.values(), ...ports(...SIZES[0]), ...rest, ...wanted.map((name) => bytes(GRAPH.output, bytes(1, name)))]);
const session = await ort.InferenceSession.create(asking, { graphOptimizationLevel: 'disabled', logSeverityLevel: 3 });
const answers = [], made = [];
for (const [height, width] of SIZES) {
  made.push(waves(height, width));
  const given = Object.fromEntries(Object.entries(made.at(-1)).map(([name, { dims, data }]) => [name, new ort.Tensor(data instanceof Float32Array ? 'float32' : 'int64', data, dims)]));
  answers.push(await session.run({
    image: new ort.Tensor('float32', new Float32Array(3 * height * width), [1, 3, height, width]),
    mask: new ort.Tensor('float32', new Float32Array(height * width), [1, 1, height, width]), ...given,
  }, wanted));
}
const rawOf = ({ data }) => Buffer.from(data.buffer, data.byteOffset, data.byteLength);
const close = (a, b) => `${a.dims}` === `${b.dims}` && a.data.constructor === b.data.constructor && a.data.every((v, i) => (typeof v === 'bigint' ? v === b.data[i] : Math.abs(v - b.data[i]) < 1e-4));

// Many values are the same table over and over. Keep one copy of each.
const copies = new Map(), added = [];
let handed = 0;
for (const name of wanted) {
  const [one, other] = answers.map((a) => a[name]), { type, dims } = one, raw = rawOf(one);
  if (!TYPES[type]) throw new Error(`${name} has a type this script can't store: ${type}`);
  if (`${dims}` !== `${other.dims}` || !raw.equals(rawOf(other))) {
    const wave = Object.keys(made[0]).find((w) => close(one, made[0][w]) && close(other, made[1][w]));
    if (!wave) throw new Error(`${name} changes with the size of the picture, and src/engine/waves.js doesn't make it.`);
    renamed.set(name, wave);
    handed++;
    continue;
  }
  const key = `${type} ${dims} ${createHash('sha256').update(raw).digest('hex')}`;
  if (!copies.has(key)) {
    copies.set(key, name);
    added.push(bytes(GRAPH.initializer, Buffer.concat([...dims.map((d) => number(1, d)), number(2, TYPES[type]), bytes(8, name), bytes(9, raw)])));
  }
  renamed.set(name, copies.get(key));
}

const kept = [...stored].filter(([name]) => read.has(name)).map(([, raw]) => raw);
const out = assemble([...live.map((n) => pointed(n.raw)), ...kept, ...added, ...ports(...SIZES[0]), ...rest]);
writeFileSync(target, out);
console.log(`stored ${added.length} values; ${handed} depend on the size and match; ${(out.length / 1e6).toFixed(1)} MB; SHA-256 ${createHash('sha256').update(out).digest('hex')}`);
process.exit(0);
