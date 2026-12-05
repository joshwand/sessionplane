import { describe, expect, it } from 'vitest';

import {
  baseUrlFor,
  canonicalFor,
  effectiveCredentialEnvVar,
  entryForId,
  isHttpUrl,
  modelIdFor,
  translateLiveModel,
  translateModelId,
  validateModelDiscovery,
  validateProfile,
  withCatalogOverrides,
  type ProviderProfile,
  COPILOT_PROXY_TRANSPORT,
} from '../src/providers.js';
import {
  ANTHROPIC_PRESET,
  OPENROUTER_PRESET,
  COPILOT_INFERENCE_PRESET,
  COPILOT_INFERENCE_PRESET_ID,
  PROVIDER_PRESETS,
  presetById,
  ZAI_PRESET,
} from '../src/provider-presets.js';

/** A two-model profile in the Anthropic wire format. */
const alpha: ProviderProfile = {
  id: 'alpha',
  displayName: 'Alpha',
  baseUrl: 'https://alpha.example/v1',
  harnesses: ['claude'],
  credentialEnvVar: 'ALPHA_API_KEY',
  catalog: [
    { id: 'alpha/big', canonical: 'big', displayName: 'Alpha Big' },
    { id: 'alpha/small', canonical: 'small' },
  ],
  primaryModel: 'alpha/big',
  subagentModel: 'alpha/small',
};

/** A second profile serving one of the same canonical models under a different id. */
const beta: ProviderProfile = {
  id: 'beta',
  displayName: 'Beta',
  baseUrl: 'https://beta.example',
  harnessBaseUrl: { codex: 'https://beta.example/openai/v1' },
  harnesses: ['claude', 'codex'],
  credentialEnvVar: 'BETA_API_KEY',
  catalog: [{ id: 'beta-big-1', canonical: 'big' }],
  primaryModel: 'beta-big-1',
  subagentModel: 'beta-big-1',
};

/**
 * A profile with no canonical overlap with alpha, used to force
 * translateModelId to fail so translateLiveModel's direct-id fallback runs
 * even when a `from` profile is supplied.
 */
const delta: ProviderProfile = {
  id: 'delta',
  displayName: 'Delta',
  baseUrl: 'https://delta.example',
  harnesses: ['claude'],
  credentialEnvVar: 'DELTA_API_KEY',
  catalog: [{ id: 'delta/model', canonical: 'delta-only' }],
  primaryModel: 'delta/model',
  subagentModel: 'delta/model',
};

/**
 * A profile that coincidentally reuses one of alpha's ids ('alpha/big') for
 * an unrelated model, alongside its own real entry for alpha's 'big'
 * canonical under a different id. Exercises the case a reviewer flagged: a
 * target catalog entry whose id equals the live id but whose canonical
 * differs from the `from` profile's canonical for that id must not win over
 * the correct canonical translation.
 */
const gamma: ProviderProfile = {
  id: 'gamma',
  displayName: 'Gamma',
  baseUrl: 'https://gamma.example',
  harnesses: ['claude'],
  credentialEnvVar: 'GAMMA_API_KEY',
  catalog: [
    { id: 'alpha/big', canonical: 'huge', displayName: 'Coincidental Match' },
    { id: 'gamma/big-model', canonical: 'big', displayName: 'Real Translation' },
  ],
  primaryModel: 'gamma/big-model',
  subagentModel: 'gamma/big-model',
};

describe('provider profile lookups', () => {
  it('maps a provider-specific id to its canonical name and back', () => {
    expect(canonicalFor(alpha, 'alpha/big')).toBe('big');
    expect(modelIdFor(alpha, 'big')).toBe('alpha/big');
    expect(entryForId(alpha, 'alpha/big')?.displayName).toBe('Alpha Big');
  });

  it('reports absence rather than inventing an id the profile does not serve', () => {
    expect(canonicalFor(alpha, 'alpha/nope')).toBeUndefined();
    expect(modelIdFor(alpha, 'nope')).toBeUndefined();
    expect(entryForId(alpha, 'alpha/nope')).toBeUndefined();
  });

  it('translates an id across profiles by canonical name', () => {
    expect(translateModelId(alpha, beta, 'alpha/big')).toBe('beta-big-1');
    expect(translateModelId(beta, alpha, 'beta-big-1')).toBe('alpha/big');
  });

  it('declines to translate a model the target profile does not serve', () => {
    // Beta has no 'small', so a fallback onto beta must skip rather than guess.
    expect(translateModelId(alpha, beta, 'alpha/small')).toBeUndefined();
  });

  it('translates both designations independently', () => {
    expect(translateModelId(alpha, alpha, alpha.primaryModel)).toBe('alpha/big');
    expect(translateModelId(alpha, alpha, alpha.subagentModel)).toBe('alpha/small');
  });

  it('uses the per-harness endpoint when the profile overrides one', () => {
    expect(baseUrlFor(beta, 'claude')).toBe('https://beta.example');
    expect(baseUrlFor(beta, 'codex')).toBe('https://beta.example/openai/v1');
    expect(baseUrlFor(alpha, 'claude')).toBe('https://alpha.example/v1');
  });
});

describe('translateLiveModel', () => {
  it('prefers canonical translation over a coincidental id match in the target catalog', () => {
    // gamma has an entry whose id equals alpha's live id ('alpha/big') but
    // whose canonical ('huge') differs from alpha's canonical for that id
    // ('big'). The correct result is gamma's real 'big' entry, reached by
    // canonical translation, not the coincidental id match.
    expect(translateLiveModel(alpha, gamma, 'alpha/big', gamma.primaryModel)).toEqual({
      model: 'gamma/big-model',
      usedLive: true,
    });
  });

  it('translates by canonical name when a `from` profile is given', () => {
    expect(translateLiveModel(alpha, beta, 'alpha/big', beta.primaryModel)).toEqual({
      model: 'beta-big-1',
      usedLive: true,
    });
  });

  it('matches the live id directly against the target catalog when there is no `from`', () => {
    expect(translateLiveModel(undefined, beta, 'beta-big-1', beta.primaryModel)).toEqual({
      model: 'beta-big-1',
      usedLive: true,
    });
  });

  it('falls back to a direct id match when canonical translation fails but a `from` is given', () => {
    // delta shares no canonical name with alpha, so translateModelId(delta,
    // alpha, ...) fails; the live id happens to match one of alpha's ids
    // directly, so that match must still win over the fallback default.
    expect(translateLiveModel(delta, alpha, 'alpha/big', 'alpha/small')).toEqual({
      model: 'alpha/big',
      usedLive: true,
    });
  });

  it('treats the live id as a canonical name against the target catalog when there is no `from`', () => {
    // 'big' is not one of beta's catalog ids, but it is one of beta's
    // canonical names.
    expect(translateLiveModel(undefined, beta, 'big', beta.primaryModel)).toEqual({
      model: 'beta-big-1',
      usedLive: true,
    });
  });

  it('falls back to the given default when nothing matches', () => {
    expect(translateLiveModel(alpha, beta, 'alpha/small', beta.primaryModel)).toEqual({
      model: beta.primaryModel,
      usedLive: false,
    });
    expect(translateLiveModel(undefined, beta, 'nope', beta.primaryModel)).toEqual({
      model: beta.primaryModel,
      usedLive: false,
    });
  });

  it('falls back to the given default when there is no live model at all', () => {
    expect(translateLiveModel(alpha, beta, undefined, beta.primaryModel)).toEqual({
      model: beta.primaryModel,
      usedLive: false,
    });
  });
});

describe('validateProfile', () => {
  it('accepts a well-formed profile', () => {
    expect(validateProfile(alpha)).toEqual([]);
  });

  it('accepts a profile whose two designations name the same model', () => {
    expect(validateProfile(beta)).toEqual([]);
  });

  it('rejects a designation that is not in the catalog', () => {
    expect(validateProfile({ ...alpha, primaryModel: 'alpha/absent' })).toEqual([
      "Profile 'alpha' designates primary model 'alpha/absent', which is not in its catalog.",
    ]);
    expect(validateProfile({ ...alpha, subagentModel: 'alpha/absent' })).toEqual([
      "Profile 'alpha' designates subagent model 'alpha/absent', which is not in its catalog.",
    ]);
  });

  it('rejects an empty catalog, and a missing endpoint', () => {
    const problems = validateProfile({
      ...alpha,
      baseUrl: '',
      harnesses: [],
      catalog: [],
    });
    expect(problems).toHaveLength(5);
    expect(problems.join('\n')).toContain('has an empty model catalog');
    expect(problems.join('\n')).toContain('names no harness');
  });

  it('accepts an empty or absent credential name', () => {
    expect(validateProfile({ ...alpha, credentialEnvVar: '' })).toEqual([]);
    const { credentialEnvVar: _omitted, ...absent } = alpha;
    expect(validateProfile(absent)).toEqual([]);
    expect(validateProfile({ ...alpha, noAuth: true, credentialEnvVar: '' })).toEqual([]);
  });

  it('resolves the effective credential variable per harness', () => {
    expect(effectiveCredentialEnvVar(alpha, 'claude')).toBe('ALPHA_API_KEY');
    expect(effectiveCredentialEnvVar(alpha, 'codex')).toBe('ALPHA_API_KEY');
    const blank = { credentialEnvVar: '  ' };
    expect(effectiveCredentialEnvVar(blank, 'claude')).toBe('ANTHROPIC_AUTH_TOKEN');
    expect(effectiveCredentialEnvVar({}, 'claude')).toBe('ANTHROPIC_AUTH_TOKEN');
    expect(effectiveCredentialEnvVar({ anthropicCredentialVar: 'ANTHROPIC_API_KEY' }, 'claude')).toBe('ANTHROPIC_API_KEY');
    expect(effectiveCredentialEnvVar({ anthropicCredentialVar: 'ANTHROPIC_API_KEY' }, 'codex')).toBe('OPENAI_API_KEY');
    expect(effectiveCredentialEnvVar(blank, 'codex')).toBe('OPENAI_API_KEY');
  });

  it('rejects a catalog that repeats an id or a canonical name', () => {
    const problems = validateProfile({
      ...alpha,
      catalog: [
        { id: 'alpha/big', canonical: 'big' },
        { id: 'alpha/big', canonical: 'huge' },
        { id: 'alpha/small', canonical: 'small' },
        { id: 'alpha/tiny', canonical: 'small' },
      ],
    });
    expect(problems.join('\n')).toContain("lists model id 'alpha/big' more than once");
    expect(problems.join('\n')).toContain("canonical name 'small'");
  });

  it('accepts a profile with no modelDiscovery', () => {
    expect(validateProfile(alpha)).toEqual([]);
  });

  it('accepts a profile that opts into modelDiscovery with no url', () => {
    expect(
      validateProfile({ ...alpha, modelDiscovery: { kind: 'openai-compatible' } }),
    ).toEqual([]);
  });

  it('accepts a profile whose modelDiscovery url is http or https', () => {
    expect(
      validateProfile({
        ...alpha,
        modelDiscovery: { kind: 'openai-compatible', url: 'http://localhost:1234/v1/models' },
      }),
    ).toEqual([]);
    expect(
      validateProfile({
        ...alpha,
        modelDiscovery: { kind: 'openai-compatible', url: 'https://gateway.example/v1/models' },
      }),
    ).toEqual([]);
  });

  it('rejects a profile whose modelDiscovery url does not parse as http(s)', () => {
    const problems = validateProfile({
      ...alpha,
      modelDiscovery: { kind: 'openai-compatible', url: 'not-a-url' },
    });
    expect(problems).toEqual(["Profile 'alpha' has an invalid modelDiscovery url."]);
  });

  it('rejects an unknown modelDiscovery kind', () => {
    const problems = validateProfile({
      ...alpha,
      // @ts-expect-error deliberately invalid kind for the runtime check
      modelDiscovery: { kind: 'ollama-native' },
    });
    expect(problems).toEqual([
      "Profile 'alpha' has an unknown modelDiscovery kind 'ollama-native'.",
    ]);
  });
});

describe('validateModelDiscovery', () => {
  it('returns no problems when absent', () => {
    expect(validateModelDiscovery(undefined, 'alpha')).toEqual([]);
  });
});

describe('isHttpUrl', () => {
  it('accepts http and https URLs', () => {
    expect(isHttpUrl('http://localhost:1234/v1/models')).toBe(true);
    expect(isHttpUrl('https://gateway.example/v1/models')).toBe(true);
  });

  it('rejects non-http(s) schemes and malformed strings', () => {
    expect(isHttpUrl('ftp://example.com')).toBe(false);
    expect(isHttpUrl('not-a-url')).toBe(false);
    expect(isHttpUrl('')).toBe(false);
  });
});

describe('withCatalogOverrides', () => {
  it('returns the profile untouched when there is nothing to overlay', () => {
    expect(withCatalogOverrides(alpha, [])).toBe(alpha);
  });

  it('appends an entry the shipped catalog does not carry', () => {
    const extended = withCatalogOverrides(alpha, [{ id: 'alpha/new', canonical: 'new' }]);
    expect(extended.catalog).toHaveLength(3);
    expect(modelIdFor(extended, 'new')).toBe('alpha/new');
    expect(alpha.catalog).toHaveLength(2);
  });

  it('replaces a shipped entry whose id the user reused', () => {
    const corrected = withCatalogOverrides(alpha, [
      { id: 'alpha/big', canonical: 'big', displayName: 'Renamed' },
    ]);
    expect(corrected.catalog).toHaveLength(2);
    expect(entryForId(corrected, 'alpha/big')?.displayName).toBe('Renamed');
  });
});

describe('shipped presets', () => {
  it('ships one preset per documented provider', () => {
    expect(PROVIDER_PRESETS.map((preset) => preset.id)).toEqual([
      'anthropic',
      'openrouter',
      'zai',
      'github-copilot',
    ]);
    for (const preset of PROVIDER_PRESETS) {
      expect(presetById(preset.id)).toBe(preset);
    }
    expect(presetById('nope')).toBeUndefined();
  });

  it('validates every preset, so a shipped one is never dead on arrival', () => {
    for (const preset of PROVIDER_PRESETS) {
      expect({ id: preset.id, problems: validateProfile(preset) }).toEqual({
        id: preset.id,
        problems: [],
      });
    }
  });

  it('gives each preset an https endpoint and a credential variable, except the daemon-resolved Copilot one', () => {
    for (const preset of PROVIDER_PRESETS.filter((item) => item.transport === undefined)) {
      expect(preset.baseUrl).toMatch(/^https:\/\//);
      expect(preset.credentialEnvVar).toMatch(/^[A-Z][A-Z0-9_]*$/);
      for (const harness of preset.harnesses) {
        expect(baseUrlFor(preset, harness)).toMatch(/^https:\/\//);
      }
    }
  });

  it('ships the Copilot preset labelled unofficial, Claude-only, with no endpoint or credential of its own', () => {
    const preset = presetById(COPILOT_INFERENCE_PRESET_ID);
    expect(preset).toBe(COPILOT_INFERENCE_PRESET);
    expect(preset?.displayName).toContain('(unofficial)');
    expect(preset?.harnesses).toEqual(['claude']);
    expect(preset?.transport).toBe(COPILOT_PROXY_TRANSPORT);
    expect(preset?.baseUrl).toBe('');
    expect(preset?.credentialEnvVar).toBeUndefined();
    expect(validateProfile(COPILOT_INFERENCE_PRESET)).toEqual([]);
  });

  it('serves the Anthropic wire format to Claude and the OpenAI one to Codex', () => {
    expect(baseUrlFor(OPENROUTER_PRESET, 'claude')).toBe('https://openrouter.ai/api');
    expect(baseUrlFor(OPENROUTER_PRESET, 'codex')).toBe('https://openrouter.ai/api/v1');
    expect(ANTHROPIC_PRESET.harnesses).toEqual(['claude']);
  });

  it('maps the same Claude models across the Anthropic and OpenRouter catalogs', () => {
    expect(translateModelId(ANTHROPIC_PRESET, OPENROUTER_PRESET, 'claude-opus-5')).toBe(
      'anthropic/claude-opus-5',
    );
    expect(translateModelId(ANTHROPIC_PRESET, OPENROUTER_PRESET, 'claude-haiku-4-5')).toBe(
      'anthropic/claude-haiku-4.5',
    );
    expect(translateModelId(OPENROUTER_PRESET, ANTHROPIC_PRESET, 'anthropic/claude-sonnet-5')).toBe(
      'claude-sonnet-5',
    );
  });

  it('finds no equivalent when falling back onto a profile that serves no Claude model', () => {
    // Z.ai serves GLM only, so a Claude session must skip it rather than
    // quietly run a different model under the same session.
    expect(translateModelId(ANTHROPIC_PRESET, ZAI_PRESET, ANTHROPIC_PRESET.primaryModel)).toBeUndefined();
    expect(
      translateModelId(ANTHROPIC_PRESET, ZAI_PRESET, ANTHROPIC_PRESET.subagentModel),
    ).toBeUndefined();
    // But GLM-4.6 is reachable through OpenRouter as well as directly.
    expect(translateModelId(ZAI_PRESET, OPENROUTER_PRESET, 'glm-4.6')).toBe('z-ai/glm-4.6');
  });

  it('lets a user add a model newer than the shipped catalog', () => {
    const extended = withCatalogOverrides(OPENROUTER_PRESET, [
      { id: 'anthropic/claude-future-9', canonical: 'claude-future-9' },
    ]);
    expect(modelIdFor(extended, 'claude-future-9')).toBe('anthropic/claude-future-9');
    expect(validateProfile(extended)).toEqual([]);
    expect(modelIdFor(OPENROUTER_PRESET, 'claude-future-9')).toBeUndefined();
  });
});

describe('validateProfile with the copilot-proxy transport', () => {
  const copilot: ProviderProfile = {
    id: 'github-copilot',
    displayName: 'GitHub Copilot',
    baseUrl: '',
    harnesses: ['claude'],
    transport: 'copilot-proxy',
    catalog: [{ id: 'claude-sonnet-5.5', canonical: 'claude-sonnet-5.5' }],
    primaryModel: 'claude-sonnet-5.5',
    subagentModel: 'claude-sonnet-5.5',
  };

  it('needs no base URL', () => {
    expect(validateProfile(copilot)).toEqual([]);
  });

  it('serves only the claude harness', () => {
    expect(validateProfile({ ...copilot, harnesses: ['claude', 'codex'] })).toEqual([
      expect.stringContaining('only the claude harness'),
    ]);
  });

  it('still requires a base URL without the transport, and rejects an unknown transport', () => {
    const { transport: _transport, ...rest } = copilot;
    expect(validateProfile(rest as ProviderProfile)).toEqual([expect.stringContaining('no base URL')]);
    expect(validateProfile({ ...copilot, baseUrl: 'https://x.example', transport: 'other' as never })).toEqual([expect.stringContaining('unknown transport')]);
  });
});
