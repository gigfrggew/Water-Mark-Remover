import type { OutputType } from './open';

const EXTENSION: Record<OutputType, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

export function outputName(name: string, type: OutputType): string {
  const base = name.replace(/\.(png|jpe?g|jfif|webp)$/i, '').replace(/-clean$/, '');
  return `${base || 'image'}-clean.${EXTENSION[type]}`;
}
