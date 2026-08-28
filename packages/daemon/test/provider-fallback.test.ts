import { describe, expect, it } from 'vitest';

import { classifyProviderError } from '../src/provider-fallback.js';

describe('classifyProviderError', () => {
  it('classifies a 429 HTTP status as quota', () => {
    expect(classifyProviderError({ httpStatus: 429 })).toBe('quota');
  });

  it('classifies the Claude SDK rate_limit error code as quota', () => {
    expect(classifyProviderError({ errorCode: 'rate_limit' })).toBe('quota');
  });

  it('classifies the Claude SDK billing_error error code as quota', () => {
    expect(classifyProviderError({ errorCode: 'billing_error' })).toBe('quota');
  });

  it('classifies a 401 auth failure as other', () => {
    expect(classifyProviderError({ httpStatus: 401 })).toBe('other');
  });

  it('classifies the live-observed Codex auth-failure shape as other', () => {
    // Verified live (TASK-31.4 probe) against a deliberately bad OpenRouter
    // key: httpStatus captured off the retry-in-progress `error`
    // notification, errorType off turn.completed's turn.error.codexErrorInfo.
    expect(classifyProviderError({ httpStatus: 401, errorType: 'other' })).toBe('other');
  });

  it('classifies an unrecognized Claude SDK error code as other', () => {
    expect(classifyProviderError({ errorCode: 'invalid_request' })).toBe('other');
  });

  it('classifies an unrecognized error type as other', () => {
    expect(classifyProviderError({ errorType: 'error_max_turns' })).toBe('other');
  });

  it('classifies an absent payload as other', () => {
    expect(classifyProviderError(undefined)).toBe('other');
  });

  it('classifies an empty payload as other', () => {
    expect(classifyProviderError({})).toBe('other');
  });
});
