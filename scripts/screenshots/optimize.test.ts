import { describe, expect, it } from 'vitest';
import { describeSizes, formatSize } from './optimize.mjs';

describe('optimize', () => {
  it('formats sizes', () => {
    expect(formatSize(2048)).toBe('2.0 KB');
    expect(describeSizes('a', 1000, 250)).toBe('a.png: 1.0 KB -> 0.2 KB (-75%)');
  });
});
