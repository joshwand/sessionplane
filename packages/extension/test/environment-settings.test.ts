import { describe, expect, it } from 'vitest';

import {
  clearEnvironmentSecret,
  environmentSecretKey,
  mergeEnvironmentLayers,
  resolveEnvironmentLayer,
  resolveProfileEnvironment,
  resolveSessionEnvironment,
  setEnvironmentSecret,
  type EnvironmentMap,
} from '../src/environment-settings.js';
import type { ConfigurationReader } from '../src/preferences.js';
import type { ProfileSecretStore } from '../src/profile-secrets.js';

function settings(values: Record<string, unknown>): ConfigurationReader {
  return {
    get<T>(key: string): T | undefined {
      return values[key] as T | undefined;
    },
    inspect: () => undefined,
  };
}

function secretStore(seed: Record<string, string> = {}) {
  const values = new Map(Object.entries(seed));
  const store: ProfileSecretStore = {
    get: (key) => Promise.resolve(values.get(key)),
    store: (key, value) => {
      values.set(key, value);
      return Promise.resolve();
    },
    delete: (key) => {
      values.delete(key);
      return Promise.resolve();
    },
  };
  return { store, values };
}

describe('environment settings', () => {
  it('leaves a session with no configuration unconfigured', async () => {
    await expect(resolveSessionEnvironment(settings({}), secretStore().store)).resolves.toEqual({ ok: true });
  });

  it('resolves plain values and secret references, with a reference winning within its layer', async () => {
    const { store } = secretStore({ [environmentSecretKey('token')]: 'secret-value' });
    await expect(resolveSessionEnvironment(settings({
      env: { REGION: 'us-east-1', TOKEN: 'literal-value' },
      envSecrets: { TOKEN: 'token' },
    }), store)).resolves.toEqual({
      ok: true,
      env: { REGION: 'us-east-1', TOKEN: 'secret-value' },
    });
  });

  it('resolves profile secret references without putting their names on the profile', async () => {
    const { store } = secretStore({ [environmentSecretKey('profile-token')]: 'secret-value' });
    await expect(resolveProfileEnvironment(
      { id: 'gateway', env: { REGION: 'profile-region', TOKEN: 'literal-value' } },
      { TOKEN: 'profile-token' },
      store,
    )).resolves.toEqual({
      ok: true,
      env: { REGION: 'profile-region', TOKEN: 'secret-value' },
    });
  });

  it('refuses invalid or missing references without exposing any secret values', async () => {
    const result = await resolveEnvironmentLayer(
      { VALID: 'literal-value' },
      { VALID: 'missing-reference' },
      secretStore().store,
      'profile gateway env',
    );
    expect(result).toEqual({ ok: false, error: 'profile gateway env secret for VALID is not configured' });
    expect(JSON.stringify(result)).not.toContain('literal-value');

    await expect(resolveEnvironmentLayer(
      { 'not-valid': 'value' },
      undefined,
      secretStore().store,
      'sessionplane.env',
    )).resolves.toEqual({ ok: false, error: 'sessionplane.env values has an invalid environment variable name' });
  });

  it('merges layers into a fresh object, with later profile values winning', () => {
    const config: EnvironmentMap = { REGION: 'workspace', SHARED: 'config' };
    const profile: EnvironmentMap = { SHARED: 'profile', ROUTING: 'gateway' };
    const merged = mergeEnvironmentLayers(config, profile);
    expect(merged).toEqual({ REGION: 'workspace', SHARED: 'profile', ROUTING: 'gateway' });
    expect(merged).not.toBe(config);
    expect(mergeEnvironmentLayers()).toBeUndefined();
  });

  it('preserves the legal __proto__ variable without prototype mutation', async () => {
    const plain = JSON.parse('{"__proto__":"plain-value"}');
    const references = JSON.parse('{"__proto__":"proto-secret"}');
    const { store } = secretStore({ [environmentSecretKey('proto-secret')]: 'secret-value' });
    const resolved = await resolveEnvironmentLayer(plain, references, store, 'sessionplane.env');
    expect(resolved).toMatchObject({ ok: true });
    const env = (resolved as { env: Record<string, string> }).env;
    expect(Object.getOwnPropertyDescriptor(env, '__proto__')?.value).toBe('secret-value');
    expect(Object.getPrototypeOf(env)).toBe(Object.prototype);
    const merged = mergeEnvironmentLayers(plain, JSON.parse('{"__proto__":"profile-value"}'))!;
    expect(Object.getOwnPropertyDescriptor(merged, '__proto__')?.value).toBe('profile-value');
  });

  it('namespaces environment secrets and preserves meaningful whitespace exactly', async () => {
    const { store, values } = secretStore();
    await setEnvironmentSecret(store, ' proxy-token ', '  saved-value  \n');
    expect([...values.entries()]).toEqual([['sessionplane.environment.proxy-token', '  saved-value  \n']]);
    await clearEnvironmentSecret(store, 'proxy-token');
    expect(values.size).toBe(0);
    await expect(setEnvironmentSecret(store, ' ', 'value')).rejects.toThrow('reference cannot be empty');
    await expect(setEnvironmentSecret(store, 'name', '')).rejects.toThrow('Environment secret cannot be empty');
    await expect(setEnvironmentSecret(store, 'name', 'value\0')).rejects.toThrow('cannot contain a NUL');
  });
});
