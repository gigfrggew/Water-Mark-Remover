import { describe, expect, test } from 'vitest';
import { sniffType } from '../../src/image/open';
import { outputName } from '../../src/image/save';

const bytes = (...b: number[]) => new Uint8Array([...b, ...new Array(16).fill(0)]);
const text = (s: string) => new TextEncoder().encode(s);

describe('file type is read from the bytes', () => {
  test('recognises PNG, JPG and WebP', () => {
    expect(sniffType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe('image/png');
    expect(sniffType(bytes(0xff, 0xd8, 0xff, 0xe1))).toBe('image/jpeg');
    expect(sniffType(text('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
  });
  test('rejects other files, including other RIFF files and empty ones', () => {
    expect(sniffType(text('RIFF\0\0\0\0WAVEfmt '))).toBeNull();
    expect(sniffType(text('hello, this is text'))).toBeNull();
    expect(sniffType(new Uint8Array())).toBeNull();
  });
});

describe('saved file name', () => {
  test.each([
    ['photo.jpg', 'image/jpeg', 'photo-clean.jpg'],
    ['photo.jpg', 'image/png', 'photo-clean.png'],
    ['my.holiday.photo.jpeg', 'image/webp', 'my.holiday.photo-clean.webp'],
    ['scan', 'image/png', 'scan-clean.png'],
    ['.png', 'image/png', 'image-clean.png'],
    ['', 'image/png', 'image-clean.png'],
    ['photo-clean.png', 'image/png', 'photo-clean.png'],
  ] as const)('%s as %s becomes %s', (name, type, want) => expect(outputName(name, type)).toBe(want));
});
