export type OutputType = 'image/png' | 'image/jpeg' | 'image/webp';

/** Reads the real file type from its first bytes. File names and reported types can be wrong. */
export function sniffType(bytes: Uint8Array): OutputType | null {
  const has = (offset: number, ...want: number[]) => want.every((b, i) => bytes[offset + i] === b);
  if (has(0, 0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (has(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (has(0, 0x52, 0x49, 0x46, 0x46) && has(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return null;
}

/** False when the file was cut off. Browsers open such files "successfully" as blank pictures. */
export function looksComplete(bytes: Uint8Array, type: OutputType): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (type === 'image/webp') return bytes.length >= 12 && view.getUint32(4, true) + 8 <= bytes.length;
  if (type === 'image/png') {
    // Walk the blocks: length, name, data, checksum. A whole file reaches one named IEND.
    for (let at = 8; at + 12 <= bytes.length; at += view.getUint32(at) + 12)
      if (view.getUint32(at + 4) === 0x49454e44) return true;
    return false;
  }
  // JPG: walk the headers and require some picture data after the start-of-scan marker.
  for (let at = 2; at + 4 <= bytes.length;) {
    if (bytes[at] !== 0xff) return true; // Unusual, so let the browser judge it.
    if (bytes[at + 1] === 0xff) { at++; continue; } // Padding.
    const next = at + 2 + view.getUint16(at + 2);
    if (bytes[at + 1] === 0xda) return next < bytes.length;
    at = next;
  }
  return false;
}

/** Above this, phones and 8 GB computers can run out of memory. */
export const MAX_PIXELS = 50_000_000;

export type OpenFailure = 'unsupported' | 'damaged' | 'too-large';

export class OpenError extends Error {
  override name = 'OpenError';
  constructor(readonly reason: OpenFailure) { super(reason); }
}

export interface Opened { canvas: HTMLCanvasElement; name: string; type: OutputType }

/** Quick check, without decoding, that a file is a whole picture. Rejects with OpenError when it isn't. */
export async function checkFile(file: Blob): Promise<OutputType> {
  const type = sniffType(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
  if (!type) throw new OpenError('unsupported');
  if (!looksComplete(new Uint8Array(await file.arrayBuffer()), type)) throw new OpenError('damaged');
  return type;
}

/** Opens a picture at full size and the right way up. Rejects with OpenError when it can't. */
export async function openImage(file: Blob & { name?: string }): Promise<Opened> {
  const type = await checkFile(file);
  const url = URL.createObjectURL(new Blob([file], { type }));
  try {
    const img = new Image();
    img.src = url;
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new OpenError('damaged'));
    });
    const { naturalWidth: width, naturalHeight: height } = img;
    if (width * height > MAX_PIXELS) throw new OpenError('too-large');
    await img.decode().catch(() => { throw new OpenError('damaged'); });
    const canvas = newCanvas(width, height);
    canvas.getContext('2d')!.drawImage(img, 0, 0);
    return { canvas, name: file.name ?? '', type };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** A canvas of the given size, or OpenError when the device refuses one that large. */
export function newCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  if (!canvas.getContext('2d')) throw new OpenError('too-large');
  return canvas;
}
