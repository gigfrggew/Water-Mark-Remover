import { describe, expect, test } from 'vitest';
import { seconds } from '../../src/ui/words';

describe('how long a repair took', () => {
  test.each([[400, 'under a second'], [950, '1 s'], [36_200, '36 s'], [59_499, '59 s'], [59_600, '1 min 0 s'], [95_000, '1 min 35 s'], [119_600, '2 min 0 s']])('%i ms reads as %s', (ms, words) => {
    expect(seconds(ms)).toBe(words);
  });
});
