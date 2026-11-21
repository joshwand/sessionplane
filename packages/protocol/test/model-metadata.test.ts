import { describe, expect, it } from 'vitest';
import { isValidContextLength, parseModelPricing, validateProfile } from '../src/providers.js';
import { OPENROUTER_PRESET } from '../src/provider-presets.js';

describe('model catalog metadata validators', () => {
  it.each([1, 8192, 1_000_000])('accepts context length %s', (value) => {
    expect(isValidContextLength(value)).toBe(true);
  });

  it.each([0, -1, NaN, Infinity, '8192', null, undefined])('rejects context length %s', (value) => {
    expect(isValidContextLength(value)).toBe(false);
  });

  it('accepts zero and positive prices', () => {
    expect(parseModelPricing({ inputPerMillionTokens: 0, outputPerMillionTokens: 15 }))
      .toEqual({ inputPerMillionTokens: 0, outputPerMillionTokens: 15 });
  });

  it.each([
    null,
    [],
    {},
    { inputPerMillionTokens: 1 },
    { inputPerMillionTokens: -1, outputPerMillionTokens: 1 },
    { inputPerMillionTokens: NaN, outputPerMillionTokens: 1 },
    { inputPerMillionTokens: '1', outputPerMillionTokens: 1 },
  ])('rejects pricing %j', (value) => {
    expect(parseModelPricing(value)).toBeUndefined();
  });

  it('keeps a catalog entry without metadata valid', () => {
    expect(validateProfile(OPENROUTER_PRESET)).toEqual([]);
  });
});
