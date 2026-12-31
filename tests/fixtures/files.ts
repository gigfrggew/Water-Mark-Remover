import { deflateSync } from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
const crc = (b: Buffer) => { let c = ~0; for (const v of b) c = crcTable[(c ^ v) & 255] ^ (c >>> 8); return ~c >>> 0; };
function chunk(type: string, body: Buffer) {
  const head = Buffer.alloc(8), tail = Buffer.alloc(4), typed = Buffer.concat([Buffer.from(type), body]);
  head.writeUInt32BE(body.length); head.write(type, 4); tail.writeUInt32BE(crc(typed));
  return Buffer.concat([head, body, tail]);
}
function encodePng(width: number, height: number, bitDepth: number, colourType: number, raw: Buffer) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = bitDepth; head[9] = colourType;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A real RGBA PNG painted pixel by pixel. */
export function png(width: number, height: number, at: (x: number, y: number) => number[]): Buffer {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw.set(at(x, y), y * (width * 4 + 1) + 1 + x * 4);
  return encodePng(width, height, 8, 6, raw);
}

/** A valid black-and-white PNG of any size that stays small on disk. */
export const hugePng = (width: number, height: number) =>
  encodePng(width, height, 1, 0, Buffer.alloc((Math.ceil(width / 8) + 1) * height));

/** Adds the "turn me 90 degrees clockwise" tag that phones write. */
export function rotatedJpeg(jpeg: Buffer): Buffer {
  const tiff = Buffer.from('4d4d002a00000008000101120003000000010006000000000000', 'hex');
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), head, body, jpeg.subarray(2)]);
}

/** Sky-like gradient with a dark "logo" bar at x 200-280, y 140-170. */
export const logoPicture = () => png(320, 200, (x, y) =>
  x >= 200 && x < 280 && y >= 140 && y < 170 ? [20, 20, 20, 255] : [60 + (x >> 2), 120 + (y >> 2), 210, 255]);
