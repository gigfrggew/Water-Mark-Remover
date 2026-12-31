import { newCanvas, type OutputType } from './open';

const EXTENSION: Record<OutputType, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

export function outputName(name: string, type: OutputType): string {
  const base = name.replace(/\.(png|jpe?g|jfif|webp)$/i, '').replace(/-clean$/, '');
  return `${base || 'image'}-clean.${EXTENSION[type]}`;
}

const QUALITY = 0.95;

/** Turns the picture into a file at full size. JPG has no transparency, so it goes on white. */
export async function encode(canvas: HTMLCanvasElement, type: OutputType): Promise<Blob> {
  const from = type === 'image/jpeg' ? onWhite(canvas) : canvas;
  const blob = await new Promise<Blob | null>((resolve) => from.toBlob(resolve, type, QUALITY));
  if (from !== canvas) from.width = from.height = 0; // Free the copy now. Phones can't wait.
  // Browsers that can't write a format quietly return a PNG instead.
  if (!blob || blob.type !== type) throw new Error(`This browser could not create a ${EXTENSION[type]} file.`);
  return blob;
}

function onWhite(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const flat = newCanvas(canvas.width, canvas.height);
  const g = flat.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, flat.width, flat.height);
  g.drawImage(canvas, 0, 0);
  return flat;
}

/** The formats this browser can write. PNG and JPG always work; Safari may lack WebP. */
export async function outputTypes(): Promise<OutputType[]> {
  const probe = newCanvas(1, 1);
  const webp = await encode(probe, 'image/webp').then(() => true, () => false);
  return webp ? ['image/png', 'image/jpeg', 'image/webp'] : ['image/png', 'image/jpeg'];
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Whether this is a touch-first device that can pass a picture to other apps, such as Photos. */
export function canShare(): boolean {
  return matchMedia('(pointer: coarse)').matches
    && !!navigator.canShare?.({ files: [new File([], 'a.png', { type: 'image/png' })] });
}

/** Opens the share sheet. Resolves false when the user closes it. */
export async function share(blob: Blob, name: string): Promise<boolean> {
  try {
    await navigator.share({ files: [new File([blob], name, { type: blob.type })] });
    return true;
  } catch (e) {
    if ((e as Error).name === 'AbortError') return false;
    throw e;
  }
}
