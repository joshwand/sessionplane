import {
  ANTHROPIC_PRESET,
  NO_AUTH_CREDENTIAL_PLACEHOLDER,
  OPENROUTER_PRESET,
  ZAI_PRESET,
  type ProviderProfile,
} from '@sessionplane/protocol';
import { describe, expect, it } from 'vitest';

import {
  credentialSafeSummary,
  launchEnv,
  resolveCredential,
  resolveProfile,
} from '../src/provider-profile.js';

const SECRET = 'sk-stored-secret';
const AMBIENT_KEY = 'sk-from-the-shell';

describe('resolveProfile with no profile', () => {
  it('changes nothing, so an unconfigured session runs as it does today', () => {
    for (const harness of ['claude', 'codex'] as const) {
      const resolved = resolveProfile({ harness });
      expect(resolved.env).toEqual({});
      expect(resolved.configOverrides).toEqual([]);
      expect(resolved.primaryModel).toBeUndefined();
      expect(resolved.subagentModel).toBeUndefined();
    }
  });

  it('applies session environment without changing the no-map launch path', () => {
    const resolved = resolveProfile({ harness: 'claude', env: { HTTP_PROXY: 'http://proxy' } });
    expect(resolved.env).toEqual({ HTTP_PROXY: 'http://proxy' });
    expect(launchEnv(resolved, { PATH: '/usr/bin' })).toEqual({ PATH: '/usr/bin', HTTP_PROXY: 'http://proxy' });
  });

  it('leaves the child environment untouched rather than replacing it with a copy', () => {
    // The Agent SDK's Options.env replaces the child environment wholesale, so
    // undefined (leave the option unset) is the only way to inherit PATH.
    const base = { PATH: '/usr/bin', HOME: '/home/dev' };
    expect(launchEnv(resolveProfile({ harness: 'claude' }), base)).toBeUndefined();
    expect(credentialSafeSummary(resolveProfile({ harness: 'claude' }))).toBe('no profile');
  });
});

describe('credential resolution', () => {
  it('prefers a stored secret', () => {
    expect(
      resolveCredential(OPENROUTER_PRESET, SECRET, { OPENROUTER_API_KEY: AMBIENT_KEY }),
    ).toEqual({ value: SECRET, source: 'secret' });
  });

  it('falls back to the variable the profile names', () => {
    expect(resolveCredential(OPENROUTER_PRESET, undefined, { OPENROUTER_API_KEY: AMBIENT_KEY }))
      .toEqual({ value: AMBIENT_KEY, source: 'environment' });
  });

  it('treats an empty secret or an empty variable as absent', () => {
    expect(resolveCredential(OPENROUTER_PRESET, '', { OPENROUTER_API_KEY: '' })).toEqual({
      value: undefined,
      source: 'missing',
    });
  });

  it('sends the fixed placeholder for a noAuth profile, ignoring any stored secret', () => {
    const profile: ProviderProfile = { ...OPENROUTER_PRESET, noAuth: true, credentialEnvVar: '' };
    expect(resolveCredential(profile, SECRET, { OPENROUTER_API_KEY: AMBIENT_KEY })).toEqual({
      value: NO_AUTH_CREDENTIAL_PLACEHOLDER,
      source: 'none',
    });
  });
});

describe('resolveProfile for a noAuth profile', () => {
  const localProxy: ProviderProfile = {
    ...ZAI_PRESET,
    id: 'local-proxy',
    displayName: 'Local Proxy',
    baseUrl: 'http://localhost:4000',
    noAuth: true,
    credentialEnvVar: '',
  };

  it('launches Claude with the placeholder bearer token and clears ANTHROPIC_API_KEY', () => {
    const resolved = resolveProfile({ harness: 'claude', profile: localProxy, ambient: {} });
    expect(resolved.env['ANTHROPIC_BASE_URL']).toBe('http://localhost:4000');
    expect(resolved.env['ANTHROPIC_AUTH_TOKEN']).toBe(NO_AUTH_CREDENTIAL_PLACEHOLDER);
    expect(resolved.env['ANTHROPIC_API_KEY']).toBe('');
    expect(resolved.credentialSource).toBe('none');
  });

  it('launches Codex with the placeholder in a default env_key when credentialEnvVar is empty', () => {
    const resolved = resolveProfile({ harness: 'codex', profile: localProxy, ambient: {} });
    expect(resolved.env['SESSIONPLANE_NO_AUTH_TOKEN']).toBe(NO_AUTH_CREDENTIAL_PLACEHOLDER);
    expect(resolved.configOverrides).toContain('model_providers.local-proxy.env_key=SESSIONPLANE_NO_AUTH_TOKEN');
  });
});

describe('profile environment precedence', () => {
  it('merges ambient, session, profile, then derived variables', () => {
    const profile = { ...OPENROUTER_PRESET, env: { ROUTING: 'profile', OPENROUTER_API_KEY: 'profile-key' } };
    const resolved = resolveProfile({
      harness: 'codex',
      profile,
      env: { ROUTING: 'session', SESSION_ONLY: 'yes', OPENROUTER_API_KEY: 'session-key' },
      ambient: { ROUTING: 'ambient', OPENROUTER_API_KEY: 'ambient-key' },
      secret: SECRET,
    });
    expect(resolved.env).toMatchObject({ ROUTING: 'profile', SESSION_ONLY: 'yes', OPENROUTER_API_KEY: SECRET });
  });

  it('uses merged session/profile environment for credential fallback', () => {
    const profile = { ...OPENROUTER_PRESET, env: { OPENROUTER_API_KEY: 'profile-key' } };
    expect(resolveProfile({ harness: 'codex', profile, env: { OPENROUTER_API_KEY: 'session-key' }, ambient: {} }).env)
      .toMatchObject({ OPENROUTER_API_KEY: 'profile-key' });
  });
});

describe('resolveProfile for the Claude harness', () => {
  it('points the harness at the profile endpoint with the stored secret', () => {
    const resolved = resolveProfile({
      harness: 'claude',
      profile: OPENROUTER_PRESET,
      secret: SECRET,
      ambient: {},
    });
    expect(resolved.env['ANTHROPIC_BASE_URL']).toBe('https://openrouter.ai/api');
    expect(resolved.env['ANTHROPIC_AUTH_TOKEN']).toBe(SECRET);
    // A key exported for api.anthropic.com must not ride along to a bearer endpoint.
    expect(resolved.env['ANTHROPIC_API_KEY']).toBe('');
    expect(resolved.credentialSource).toBe('secret');
    expect(resolved.configOverrides).toEqual([]);
  });

  it('sends the direct Anthropic API its key variable rather than a bearer token', () => {
    const resolved = resolveProfile({
      harness: 'claude',
      profile: ANTHROPIC_PRESET,
      secret: SECRET,
      ambient: {},
    });
    expect(resolved.env).toEqual({
      ANTHROPIC_BASE_URL: 'https://api.anthropic.com',
      ANTHROPIC_API_KEY: SECRET,
      CLAUDE_CODE_SUBAGENT_MODEL: 'claude-haiku-4-5',
    });
    expect(resolved.env['ANTHROPIC_AUTH_TOKEN']).toBeUndefined();
  });

  it('resolves from the ambient variable when nothing is stored, identically otherwise', () => {
    const stored = resolveProfile({
      harness: 'claude',
      profile: ZAI_PRESET,
      secret: AMBIENT_KEY,
      ambient: {},
    });
    const ambient = resolveProfile({
      harness: 'claude',
      profile: ZAI_PRESET,
      ambient: { ZAI_API_KEY: AMBIENT_KEY },
    });
    expect(ambient.env).toEqual(stored.env);
    expect(ambient.credentialSource).toBe('environment');
    expect(stored.credentialSource).toBe('secret');
  });

  it('still sets the endpoint when no credential can be found anywhere', () => {
    const resolved = resolveProfile({ harness: 'claude', profile: ZAI_PRESET, ambient: {} });
    expect(resolved.env['ANTHROPIC_BASE_URL']).toBe('https://api.z.ai/api/anthropic');
    expect(resolved.env['ANTHROPIC_AUTH_TOKEN']).toBeUndefined();
    expect(resolved.credentialSource).toBe('missing');
  });

  it('leaves an existing key alone when it has no token to replace it with', () => {
    // Blanking ANTHROPIC_API_KEY with nothing to put in its place would strip
    // the auth the user's shell already had and leave the session with none.
    const resolved = resolveProfile({ harness: 'claude', profile: ZAI_PRESET, ambient: {} });
    expect(resolved.env).not.toHaveProperty('ANTHROPIC_API_KEY');
    expect(launchEnv(resolved, { ANTHROPIC_API_KEY: 'sk-users-own-key' })).toMatchObject({
      ANTHROPIC_API_KEY: 'sk-users-own-key',
    });
  });

  it('clears an inherited key once a bearer token supersedes it', () => {
    const resolved = resolveProfile({
      harness: 'claude',
      profile: ZAI_PRESET,
      secret: SECRET,
      ambient: {},
    });
    expect(launchEnv(resolved, { ANTHROPIC_API_KEY: 'sk-users-own-key' })).toMatchObject({
      ANTHROPIC_API_KEY: '',
      ANTHROPIC_AUTH_TOKEN: SECRET,
    });
  });

  it('merges onto the inherited environment rather than discarding it', () => {
    const resolved = resolveProfile({
      harness: 'claude',
      profile: ANTHROPIC_PRESET,
      secret: SECRET,
      ambient: {},
    });
    expect(launchEnv(resolved, { PATH: '/usr/bin' })).toEqual({
      PATH: '/usr/bin',
      ANTHROPIC_BASE_URL: 'https://api.anthropic.com',
      ANTHROPIC_API_KEY: SECRET,
      CLAUDE_CODE_SUBAGENT_MODEL: 'claude-haiku-4-5',
    });
  });
});

describe('resolveProfile for the Codex harness', () => {
  it('declares the endpoint as a config override and selects it', () => {
    const resolved = resolveProfile({
      harness: 'codex',
      profile: OPENROUTER_PRESET,
      secret: SECRET,
      ambient: {},
    });
    expect(resolved.configOverrides).toEqual([
      'model_providers.openrouter.name=OpenRouter',
      'model_providers.openrouter.base_url=https://openrouter.ai/api/v1',
      'model_providers.openrouter.env_key=OPENROUTER_API_KEY',
      'model_providers.openrouter.wire_api=responses',
      'model_provider=openrouter',
    ]);
    // env_key names the variable, so the credential goes in under that name.
    expect(resolved.env).toEqual({ OPENROUTER_API_KEY: SECRET });
  });

  it('uses the OpenAI-format endpoint, not the Anthropic one', () => {
    const claude = resolveProfile({ harness: 'claude', profile: ZAI_PRESET, ambient: {} });
    const codex = resolveProfile({ harness: 'codex', profile: ZAI_PRESET, ambient: {} });
    expect(claude.env['ANTHROPIC_BASE_URL']).toBe('https://api.z.ai/api/anthropic');
    expect(codex.configOverrides).toContain(
      'model_providers.zai.base_url=https://api.z.ai/api/paas/v4',
    );
  });

  it('sets no ANTHROPIC_ variable, which Codex would not read', () => {
    const resolved = resolveProfile({
      harness: 'codex',
      profile: OPENROUTER_PRESET,
      secret: SECRET,
      ambient: {},
    });
    expect(Object.keys(resolved.env).filter((k) => k.startsWith('ANTHROPIC_'))).toEqual([]);
  });
});

describe('model designations', () => {
  it('carries both designations from the profile', () => {
    const resolved = resolveProfile({ harness: 'claude', profile: OPENROUTER_PRESET, ambient: {} });
    expect(resolved.primaryModel).toBe('anthropic/claude-opus-5');
    expect(resolved.subagentModel).toBe('anthropic/claude-haiku-4.5');
  });

  it('lets a session override either designation independently', () => {
    const resolved = resolveProfile({
      harness: 'claude',
      profile: OPENROUTER_PRESET,
      ambient: {},
      primaryModel: 'anthropic/claude-sonnet-5',
    });
    expect(resolved.primaryModel).toBe('anthropic/claude-sonnet-5');
    expect(resolved.subagentModel).toBe('anthropic/claude-haiku-4.5');
  });

  it('renders the subagent designation as CLAUDE_CODE_SUBAGENT_MODEL for Claude', () => {
    // Verified live (TASK-31.2 probe): a real delegated run's sidechain
    // transcript recorded exactly the model this variable named, for a
    // built-in agent type with no Options.agents definition.
    const resolved = resolveProfile({ harness: 'claude', profile: OPENROUTER_PRESET, ambient: {} });
    expect(resolved.env['CLAUDE_CODE_SUBAGENT_MODEL']).toBe('anthropic/claude-haiku-4.5');
  });

  it('keeps the subagent designation out of the Codex environment', () => {
    // default_subagent_model exists in the codex binary but its config table
    // path is unconfirmed; a guessed key would silently run delegated work on
    // the wrong model, so the designation stays data-only for Codex.
    const resolved = resolveProfile({ harness: 'codex', profile: OPENROUTER_PRESET, ambient: {} });
    expect(Object.values(resolved.env)).not.toContain(resolved.subagentModel);
    expect(resolved.configOverrides.join(' ')).not.toContain('subagent');
  });
});

describe('credentialSafeSummary', () => {
  it('names the variables it sets without ever printing a value', () => {
    const resolved = resolveProfile({
      harness: 'claude',
      profile: OPENROUTER_PRESET,
      secret: SECRET,
      ambient: {},
    });
    const summary = credentialSafeSummary(resolved);
    expect(summary).toContain('ANTHROPIC_AUTH_TOKEN');
    expect(summary).toContain('credential from secret');
    expect(summary).not.toContain(SECRET);
  });
});

describe('a user-defined profile', () => {
  const custom: ProviderProfile = {
    id: 'inhouse',
    displayName: 'In-house gateway',
    baseUrl: 'https://gateway.internal/anthropic',
    harnesses: ['claude'],
    credentialEnvVar: 'GATEWAY_TOKEN',
    catalog: [{ id: 'gw-opus', canonical: 'claude-opus-5' }],
    primaryModel: 'gw-opus',
    subagentModel: 'gw-opus',
  };

  it('resolves exactly like a shipped preset', () => {
    const resolved = resolveProfile({
      harness: 'claude',
      profile: custom,
      ambient: { GATEWAY_TOKEN: AMBIENT_KEY },
    });
    expect(resolved.env).toEqual({
      ANTHROPIC_BASE_URL: 'https://gateway.internal/anthropic',
      ANTHROPIC_AUTH_TOKEN: AMBIENT_KEY,
      ANTHROPIC_API_KEY: '',
      CLAUDE_CODE_SUBAGENT_MODEL: 'gw-opus',
    });
    expect(resolved.credentialSource).toBe('environment');
  });
});

describe('profile with no credentialEnvVar', () => {
  const unnamed: ProviderProfile = {
    ...OPENROUTER_PRESET,
    id: 'unnamed',
    harnesses: ['claude', 'codex'],
    credentialEnvVar: '',
  };
  const absent: ProviderProfile = { ...unnamed };
  delete absent.credentialEnvVar;

  it('reads ANTHROPIC_AUTH_TOKEN from the environment for Claude', () => {
    const resolved = resolveProfile({ harness: 'claude', profile: unnamed, ambient: { ANTHROPIC_AUTH_TOKEN: AMBIENT_KEY } });
    expect(resolved.credentialSource).toBe('environment');
    expect(resolved.env['ANTHROPIC_AUTH_TOKEN']).toBe(AMBIENT_KEY);
  });

  it('reads the profile anthropicCredentialVar from the environment for Claude', () => {
    const profile: ProviderProfile = { ...absent, anthropicCredentialVar: 'ANTHROPIC_API_KEY' };
    expect(resolveCredential(profile, undefined, { ANTHROPIC_API_KEY: AMBIENT_KEY }, 'claude')).toEqual({
      value: AMBIENT_KEY,
      source: 'environment',
    });
  });

  it('uses OPENAI_API_KEY for Codex env and env_key', () => {
    const resolved = resolveProfile({ harness: 'codex', profile: absent, secret: SECRET, ambient: {} });
    expect(resolved.env['OPENAI_API_KEY']).toBe(SECRET);
    expect(resolved.configOverrides).toContain('model_providers.unnamed.env_key=OPENAI_API_KEY');
  });

  it('falls back to the ambient OPENAI_API_KEY for Codex', () => {
    expect(resolveCredential(unnamed, undefined, { OPENAI_API_KEY: AMBIENT_KEY }, 'codex')).toEqual({
      value: AMBIENT_KEY,
      source: 'environment',
    });
  });

  it('defaults the harness to the profile first harness', () => {
    const codexOnly: ProviderProfile = { ...unnamed, harnesses: ['codex'] };
    expect(resolveCredential(codexOnly, undefined, { OPENAI_API_KEY: AMBIENT_KEY }).source).toBe('environment');
  });
});
