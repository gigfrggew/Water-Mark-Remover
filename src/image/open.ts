export type OutputType = 'image/png' | 'image/jpeg' | 'image/webp';

/** Reads the real file type from its first bytes. File names and reported types can be wrong. */
export function sniffType(bytes: Uint8Array): OutputType | null {
  const has = (offset: number, ...want: number[]) => want.every((b, i) => bytes[offset + i] === b);
  if (has(0, 0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (has(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (has(0, 0x52, 0x49, 0x46, 0x46) && has(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return null;
}
