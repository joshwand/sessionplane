import { describe, expect, it } from 'vitest';

import type { ProviderProfile } from '@sessionplane/protocol';

import {
  classifyProviderError,
  nextFallbackEntry,
  type ProfileFallbackEntry,
} from '../src/provider-fallback.js';

function profile(overrides: Partial<ProviderProfile> & { id: string }): ProviderProfile {
  return {
    displayName: overrides.id,
    baseUrl: `https://${overrides.id}.example`,
    harnesses: ['claude'],
    credentialEnvVar: `${overrides.id.toUpperCase()}_API_KEY`,
    catalog: [{ id: `${overrides.id}/opus`, canonical: 'claude-opus-4.1' }],
    primaryModel: `${overrides.id}/opus`,
    subagentModel: `${overrides.id}/opus`,
    ...overrides,
  };
}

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

  it('classifies a 402 payment-required status as quota (OpenRouter insufficient credits)', () => {
    expect(classifyProviderError({ httpStatus: 402 })).toBe('quota');
  });

  it('classifies a 401 auth failure as other', () => {
    expect(classifyProviderError({ httpStatus: 401 })).toBe('other');
  });

  it('classifies a 403 permission failure as other', () => {
    expect(classifyProviderError({ httpStatus: 403 })).toBe('other');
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

describe('nextFallbackEntry', () => {
  it('picks the next entry and translates both model designations by canonical name', () => {
    const primary = profile({ id: 'primary' });
    const secondary = profile({
      id: 'secondary',
      catalog: [{ id: 'secondary/big', canonical: 'claude-opus-4.1' }],
    });
    const chain: ProfileFallbackEntry[] = [{ profile: primary }, { profile: secondary }];
    const selection = nextFallbackEntry(chain, 0, 'primary/opus', 'primary/opus');
    expect(selection).toEqual({
      index: 1,
      entry: chain[1],
      primaryModel: 'secondary/big',
      subagentModel: 'secondary/big',
    });
  });

  it('skips an entry that cannot serve an equivalent for either designation', () => {
    const primary = profile({ id: 'primary' });
    // No canonical overlap with primary's catalog at all.
    const unrelated = profile({
      id: 'unrelated',
      catalog: [{ id: 'unrelated/model', canonical: 'some-other-model' }],
    });
    const usable = profile({
      id: 'usable',
      catalog: [{ id: 'usable/big', canonical: 'claude-opus-4.1' }],
    });
    const chain: ProfileFallbackEntry[] = [
      { profile: primary },
      { profile: unrelated },
      { profile: usable },
    ];
    const selection = nextFallbackEntry(chain, 0, 'primary/opus', 'primary/opus');
    expect(selection?.index).toBe(2);
    expect(selection?.entry.profile.id).toBe('usable');
  });

  it('skips an entry that can serve the primary model but not the subagent model', () => {
    const primary = profile({
      id: 'primary',
      catalog: [
        { id: 'primary/opus', canonical: 'claude-opus-4.1' },
        { id: 'primary/haiku', canonical: 'claude-haiku-4.5' },
      ],
      primaryModel: 'primary/opus',
      subagentModel: 'primary/haiku',
    });
    const partial = profile({
      id: 'partial',
      // Serves the primary designation's canonical model, but not the subagent's.
      catalog: [{ id: 'partial/opus', canonical: 'claude-opus-4.1' }],
    });
    const full = profile({
      id: 'full',
      catalog: [
        { id: 'full/opus', canonical: 'claude-opus-4.1' },
        { id: 'full/haiku', canonical: 'claude-haiku-4.5' },
      ],
    });
    const chain: ProfileFallbackEntry[] = [
      { profile: primary },
      { profile: partial },
      { profile: full },
    ];
    const selection = nextFallbackEntry(chain, 0, 'primary/opus', 'primary/haiku');
    expect(selection?.entry.profile.id).toBe('full');
    expect(selection?.primaryModel).toBe('full/opus');
    expect(selection?.subagentModel).toBe('full/haiku');
  });

  it('returns undefined when nothing after the current index can serve both designations', () => {
    const primary = profile({ id: 'primary' });
    const unrelated = profile({
      id: 'unrelated',
      catalog: [{ id: 'unrelated/model', canonical: 'some-other-model' }],
    });
    const chain: ProfileFallbackEntry[] = [{ profile: primary }, { profile: unrelated }];
    expect(nextFallbackEntry(chain, 0, 'primary/opus', 'primary/opus')).toBeUndefined();
  });

  it('returns undefined when already at the last entry', () => {
    const primary = profile({ id: 'primary' });
    const secondary = profile({
      id: 'secondary',
      catalog: [{ id: 'secondary/big', canonical: 'claude-opus-4.1' }],
    });
    const chain: ProfileFallbackEntry[] = [{ profile: primary }, { profile: secondary }];
    expect(nextFallbackEntry(chain, 1, 'secondary/big', 'secondary/big')).toBeUndefined();
  });
});
