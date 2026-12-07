import { describe, expect, it } from 'vitest';
import {
  NANO_AIU_PER_CREDIT,
  USD_PER_CREDIT,
  creditsFromNanoAiu,
  isValidContextLength,
  parseModelPricing,
  parseModelUnavailable,
  pricingFromCredits,
  validateProfile,
  type ModelCatalogEntry,
} from '../src/providers.js';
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

  it('keeps valid credit prices, with and without cache read', () => {
    const base = { inputPerMillionTokens: 3, outputPerMillionTokens: 15 };
    expect(parseModelPricing({ ...base, credits: { inputPerMillionTokens: 300, outputPerMillionTokens: 1500 } }))
      .toEqual({ ...base, credits: { inputPerMillionTokens: 300, outputPerMillionTokens: 1500 } });
    const full = { inputPerMillionTokens: 300, outputPerMillionTokens: 1500, cacheReadPerMillionTokens: 30 };
    expect(parseModelPricing({ ...base, credits: full })).toEqual({ ...base, credits: full });
  });

  it.each([
    null,
    [],
    {},
    { inputPerMillionTokens: -1, outputPerMillionTokens: 1 },
    { inputPerMillionTokens: 1, outputPerMillionTokens: NaN },
    { inputPerMillionTokens: 1, outputPerMillionTokens: 1, cacheReadPerMillionTokens: -2 },
    { inputPerMillionTokens: 1, outputPerMillionTokens: 1, cacheReadPerMillionTokens: '1' },
  ])('rejects pricing with bad credits %j', (credits) => {
    expect(parseModelPricing({ inputPerMillionTokens: 1, outputPerMillionTokens: 1, credits })).toBeUndefined();
  });

  it('converts nano-AIU and builds pricing from credits', () => {
    expect(NANO_AIU_PER_CREDIT).toBe(1e9);
    expect(USD_PER_CREDIT).toBe(0.01);
    expect(creditsFromNanoAiu(2.5e9)).toBe(2.5);
    expect(creditsFromNanoAiu(0)).toBe(0);
    const credits = { inputPerMillionTokens: 300, outputPerMillionTokens: 1500, cacheReadPerMillionTokens: 30 };
    expect(pricingFromCredits(credits)).toEqual({ inputPerMillionTokens: 3, outputPerMillionTokens: 15, credits });
  });

  it('round-trips a catalog entry with unavailable', () => {
    const entry: ModelCatalogEntry = {
      id: 'gpt-x',
      canonical: 'gpt-x',
      unavailable: { code: 'policy-disabled', message: 'Disabled by policy' },
    };
    const copy = JSON.parse(JSON.stringify(entry)) as ModelCatalogEntry;
    expect(copy).toEqual(entry);
    expect(parseModelUnavailable(copy.unavailable)).toEqual(entry.unavailable);
    expect(parseModelUnavailable({ code: 'm' })).toEqual({ code: 'm' });
    expect(parseModelUnavailable({ code: '' })).toBeUndefined();
    expect(parseModelUnavailable(null)).toBeUndefined();
  });
});
