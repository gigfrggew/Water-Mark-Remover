import { describe, expect, test } from 'vitest';
import { looksComplete, sniffType } from '../../src/image/open';
import { outputName } from '../../src/image/save';
import { png } from '../fixtures/files';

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

describe('cut-off files are spotted, because browsers open them as blank pictures', () => {
  const whole = png(4, 4, () => [1, 2, 3, 255]);
  test('PNG', () => {
    expect(looksComplete(whole, 'image/png')).toBe(true);
    expect(looksComplete(Buffer.concat([whole, Buffer.from('extra data after the end')]), 'image/png')).toBe(true);
    expect(looksComplete(whole.subarray(0, whole.length - 12), 'image/png')).toBe(false);
    expect(looksComplete(whole.subarray(0, 40), 'image/png')).toBe(false);
  });
  test('JPG: must reach its end marker after the picture data starts', () => {
    const start = [0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1], scan = [0xff, 0xda, 0, 3, 1], end = [0xff, 0xd9];
    const complete = (...b: number[]) => looksComplete(new Uint8Array(b), 'image/jpeg');
    expect(complete(...start, ...scan, 7, 7, 7, ...end)).toBe(true);
    expect(complete(...start, ...scan, 7, 7, 7, ...end, 0, 0, 0)).toBe(true); // extra bytes after the end are common
    expect(complete(...start, ...scan, 7, 7, 7)).toBe(false); // half downloaded: would open with a grey lower half
    expect(complete(...start, ...scan)).toBe(false);
    expect(complete(...start)).toBe(false);
    // A small preview inside the headers has its own end marker. That one doesn't count.
    expect(complete(0xff, 0xd8, 0xff, 0xe1, 0, 4, ...end, ...scan, 7, 7)).toBe(false);
    // Padding bytes between headers are legal, and unusual headers are left for the browser to judge.
    expect(complete(...start, 0xff, 0xff, ...scan, 7, ...end)).toBe(true);
    expect(complete(...start, 0, 0, 0, 0, 0, 0)).toBe(true);
  });
  test('WebP: shorter than its own stated length is damaged', () => {
    const webp = (stated: number) => new Uint8Array([0x52, 0x49, 0x46, 0x46, stated, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 1, 2]);
    expect(looksComplete(webp(6), 'image/webp')).toBe(true);
    expect(looksComplete(webp(90), 'image/webp')).toBe(false);
  });
});
