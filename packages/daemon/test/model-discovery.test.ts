import { describe, expect, it, vi } from 'vitest';

import { validateProfile, type ProviderProfile } from '@sessionplane/protocol';

import {
  ModelDiscoveryService,
  mergeDiscoveredCatalog,
  scopedCanonical,
  type CatalogDiscoveryAdapter,
  type DiscoveredCatalogEntry,
  type DiscoveryFetch,
} from '../src/model-discovery.js';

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

/** A fake adapter whose fetch behavior the test controls directly. */
function fakeAdapter(options: {
  requiresCredential?: boolean;
  fetch: CatalogDiscoveryAdapter['fetch'];
}): CatalogDiscoveryAdapter & { fetch: ReturnType<typeof vi.fn> } {
  const fetchSpy = vi.fn(options.fetch);
  return {
    name: 'fake',
    requiresCredential: options.requiresCredential ?? false,
    handles: (candidate) => candidate.id === 'fake-provider',
    fetch: fetchSpy,
  };
}

describe('mergeDiscoveredCatalog', () => {
  it('keeps the shipped canonical and displayName for a matching id', () => {
    const base = profile({
      id: 'p',
      catalog: [{ id: 'p/opus', canonical: 'claude-opus-4.1', displayName: 'Opus' }],
    });
    const merged = mergeDiscoveredCatalog(base, [
      { id: 'p/opus', canonical: 'something-else', displayName: 'Different label' },
    ]);
    expect(merged.catalog).toEqual([
      { id: 'p/opus', canonical: 'claude-opus-4.1', displayName: 'Opus' },
    ]);
  });

  it('appends a new id using the adapter-declared canonical', () => {
    const base = profile({ id: 'p' });
    const merged = mergeDiscoveredCatalog(base, [
      { id: 'p/new-model', canonical: 'claude-shiny-5', displayName: 'Shiny' },
    ]);
    expect(merged.catalog).toContainEqual({
      id: 'p/new-model',
      canonical: 'claude-shiny-5',
      displayName: 'Shiny',
    });
  });

  it('assigns a profile-scoped canonical when the adapter declares none', () => {
    const base = profile({ id: 'p' });
    const merged = mergeDiscoveredCatalog(base, [{ id: 'p/mystery-model' }]);
    expect(merged.catalog).toContainEqual({
      id: 'p/mystery-model',
      canonical: scopedCanonical('p', 'p/mystery-model'),
      displayName: undefined,
    });
  });

  it('falls back to a profile-scoped canonical on a collision with a different id', () => {
    const base = profile({
      id: 'p',
      catalog: [{ id: 'p/opus', canonical: 'claude-opus-4.1' }],
    });
    const merged = mergeDiscoveredCatalog(base, [
      { id: 'p/impostor', canonical: 'claude-opus-4.1' },
    ]);
    const impostorEntry = merged.catalog.find((entry) => entry.id === 'p/impostor');
    expect(impostorEntry?.canonical).toBe(scopedCanonical('p', 'p/impostor'));
    expect(validateProfile(merged)).toEqual([]);
  });

  it('produces a profile that always passes validateProfile', () => {
    const base = profile({ id: 'p' });
    const merged = mergeDiscoveredCatalog(base, [
      { id: 'p/a', canonical: 'shared' },
      { id: 'p/b', canonical: 'shared' },
      { id: 'p/c' },
    ]);
    expect(validateProfile(merged)).toEqual([]);
  });
});

describe('ModelDiscoveryService', () => {
  function jsonResponse(body: unknown, ok = true, status = 200) {
    return { ok, status, json: async () => body };
  }

  it('merges a successful fetch over the shipped catalog', async () => {
    const base = profile({ id: 'fake-provider' });
    const discovered: DiscoveredCatalogEntry[] = [
      { id: 'fake-provider/new', canonical: 'claude-new' },
    ];
    const adapter = fakeAdapter({ fetch: async () => discovered });
    const service = new ModelDiscoveryService();
    service.registerAdapter(adapter);

    const resolved = await service.resolveCatalog(base, undefined);
    expect(resolved.catalog).toContainEqual({
      id: 'fake-provider/new',
      canonical: 'claude-new',
      displayName: undefined,
    });
    expect(resolved.catalog).toContainEqual(base.catalog[0]);
  });

  it('does not refetch within the TTL window', async () => {
    const base = profile({ id: 'fake-provider' });
    const adapter = fakeAdapter({ fetch: async () => [{ id: 'fake-provider/new' }] });
    let now = 1000;
    const service = new ModelDiscoveryService({ clock: () => now, ttlMs: 1000 });
    service.registerAdapter(adapter);

    await service.resolveCatalog(base, undefined);
    now += 500;
    await service.resolveCatalog(base, undefined);
    expect(adapter.fetch).toHaveBeenCalledTimes(1);
  });

  it('refetches after the TTL expires', async () => {
    const base = profile({ id: 'fake-provider' });
    const adapter = fakeAdapter({ fetch: async () => [{ id: 'fake-provider/new' }] });
    let now = 1000;
    const service = new ModelDiscoveryService({ clock: () => now, ttlMs: 1000 });
    service.registerAdapter(adapter);

    await service.resolveCatalog(base, undefined);
    now += 1500;
    await service.resolveCatalog(base, undefined);
    expect(adapter.fetch).toHaveBeenCalledTimes(2);
  });

  it('falls back to the shipped catalog when the fetch rejects', async () => {
    const base = profile({ id: 'fake-provider' });
    const adapter = fakeAdapter({
      fetch: async () => {
        throw new Error('network down');
      },
    });
    const service = new ModelDiscoveryService();
    service.registerAdapter(adapter);

    const resolved = await service.resolveCatalog(base, undefined);
    expect(resolved).toEqual(base);
  });

  it('falls back to the shipped catalog on a non-OK response', async () => {
    const base = profile({ id: 'fake-provider' });
    const fetchImpl: DiscoveryFetch = async () => jsonResponse({}, false, 500);
    const adapter: CatalogDiscoveryAdapter = {
      name: 'fake',
      requiresCredential: false,
      handles: (candidate) => candidate.id === 'fake-provider',
      fetch: async ({ fetchImpl: f }) => {
        const response = await f('https://fake-provider.example/models');
        if (!response.ok) throw new Error(`bad status ${response.status}`);
        return [];
      },
    };
    const service = new ModelDiscoveryService({ fetchImpl });
    service.registerAdapter(adapter);

    const resolved = await service.resolveCatalog(base, undefined);
    expect(resolved).toEqual(base);
  });

  it('falls back to the shipped catalog on a timeout', async () => {
    const base = profile({ id: 'fake-provider' });
    const adapter: CatalogDiscoveryAdapter = {
      name: 'fake',
      requiresCredential: false,
      handles: (candidate) => candidate.id === 'fake-provider',
      fetch: async ({ signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    };
    const service = new ModelDiscoveryService({ timeoutMs: 5 });
    service.registerAdapter(adapter);

    const resolved = await service.resolveCatalog(base, undefined);
    expect(resolved).toEqual(base);
  });

  it('never calls the adapter when a required credential is missing', async () => {
    const base = profile({ id: 'fake-provider' });
    const adapter = fakeAdapter({ requiresCredential: true, fetch: async () => [] });
    const service = new ModelDiscoveryService();
    service.registerAdapter(adapter);

    const resolved = await service.resolveCatalog(base, undefined);
    expect(resolved).toEqual(base);
    expect(adapter.fetch).not.toHaveBeenCalled();
  });

  it('returns the shipped profile unchanged when no adapter handles it', async () => {
    const base = profile({ id: 'unhandled-provider' });
    const service = new ModelDiscoveryService();
    service.registerAdapter(fakeAdapter({ fetch: async () => [] }));

    const resolved = await service.resolveCatalog(base, undefined);
    expect(resolved).toEqual(base);
  });

  it('returns the shipped profile and does not reject when adapter.handles throws', async () => {
    const base = profile({ id: 'fake-provider' });
    const badAdapter: CatalogDiscoveryAdapter = {
      name: 'bad',
      requiresCredential: false,
      handles: () => {
        throw new Error('handles threw');
      },
      fetch: async () => [],
    };
    const service = new ModelDiscoveryService();
    service.registerAdapter(badAdapter);

    const resolved = await service.resolveCatalog(base, undefined);
    expect(resolved).toEqual(base);
  });

  it('deduplicates concurrent calls with the same cache key', async () => {
    const base = profile({ id: 'fake-provider' });
    let fetchCount = 0;
    const delayedAdapter = fakeAdapter({
      fetch: async () => {
        fetchCount += 1;
        await new Promise((resolve) => setTimeout(resolve, 50));
        return [{ id: 'fake-provider/new' }];
      },
    });
    const service = new ModelDiscoveryService();
    service.registerAdapter(delayedAdapter);

    const [result1, result2] = await Promise.all([
      service.resolveCatalog(base, undefined),
      service.resolveCatalog(base, undefined),
    ]);

    expect(fetchCount).toBe(1);
    expect(result1.catalog).toContainEqual({
      id: 'fake-provider/new',
      canonical: scopedCanonical('fake-provider', 'fake-provider/new'),
      displayName: undefined,
    });
    expect(result2).toEqual(result1);
  });

  it('refetches with a different credential within the TTL', async () => {
    const base = profile({ id: 'fake-provider' });
    let callCount = 0;
    const credentialAdapter = fakeAdapter({
      requiresCredential: true,
      fetch: async ({ credential }) => {
        callCount += 1;
        return [{ id: 'fake-provider/model', canonical: `model-cred-${credential?.slice(0, 3)}` }];
      },
    });
    let now = 1000;
    const service = new ModelDiscoveryService({ clock: () => now, ttlMs: 10000 });
    service.registerAdapter(credentialAdapter);

    const result1 = await service.resolveCatalog(base, 'cred-alpha');
    const result2 = await service.resolveCatalog(base, 'cred-alpha');
    const result3 = await service.resolveCatalog(base, 'cred-beta');

    expect(callCount).toBe(2);
    expect(result1.catalog).toContainEqual({
      id: 'fake-provider/model',
      canonical: 'model-cred-cre',
    });
    expect(result2).toEqual(result1);
    expect(result3.catalog).toContainEqual({
      id: 'fake-provider/model',
      canonical: 'model-cred-cre',
    });
  });
});

describe('detailed discovery states', () => {
  it('returns live, cached, stale and retries a failed refresh', async () => {
    const base = profile({ id: 'fake-provider' });
    const adapter = fakeAdapter({ fetch: async () => [{ id: 'new' }] });
    const service = new ModelDiscoveryService();
    service.registerAdapter(adapter);
    expect((await service.resolveCatalogDetailed(base, 'key')).source).toBe('live');
    expect((await service.resolveCatalogDetailed(base, 'key')).source).toBe('cached');
    adapter.fetch.mockRejectedValueOnce(new Error('secret endpoint'));
    const stale = await service.resolveCatalogDetailed(base, 'key', true);
    expect(stale).toMatchObject({ source: 'stale', error: 'unavailable' });
    expect(stale.profile.catalog.map((entry) => entry.id)).toContain('new');
    expect((await service.resolveCatalogDetailed(base, 'key')).source).toBe('live');
  });

  it('partitions by endpoint/config and complete credential, and keeps logs safe', async () => {
    const base = profile({ id: 'fake-provider' });
    const warn = vi.fn();
    const adapter = fakeAdapter({ fetch: async () => [{ id: 'new' }] });
    const service = new ModelDiscoveryService({ logger: { warn } });
    service.registerAdapter(adapter);
    await service.resolveCatalogDetailed(base, 'secret');
    await service.resolveCatalogDetailed({ ...base, baseUrl: 'https://other.test' }, 'secret');
    await service.resolveCatalogDetailed(base, 'rotated-secret');
    expect(adapter.fetch).toHaveBeenCalledTimes(3);
    adapter.fetch.mockRejectedValueOnce(new Error('secret https://private.test/?key=secret'));
    await service.resolveCatalogDetailed(base, 'secret', true);
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/secret|private/);
  });

  it('bounds adapters that ignore AbortSignal and reports auth/unsupported', async () => {
    const base = profile({ id: 'fake-provider' });
    const service = new ModelDiscoveryService({ timeoutMs: 5 });
    expect(await service.resolveCatalogDetailed(base, undefined)).toMatchObject({ error: 'unsupported' });
    service.registerAdapter(fakeAdapter({ requiresCredential: true, fetch: () => new Promise(() => {}) }));
    expect(await service.resolveCatalogDetailed(base, undefined)).toMatchObject({ error: 'auth' });
    expect(await service.resolveCatalogDetailed(base, 'key')).toMatchObject({ error: 'timeout', source: 'fallback' });
  });
});

describe('unavailable models and cacheScope', () => {
  const POLICY = { code: 'policy-disabled', message: 'Disabled' };

  it('carries a live unavailable marker into the merged catalog for new and known ids', () => {
    const base = profile({ id: 'p', catalog: [{ id: 'p/opus', canonical: 'claude-opus-4.1' }] });
    const merged = mergeDiscoveredCatalog(base, [
      { id: 'p/opus', unavailable: POLICY },
      { id: 'p/new', unavailable: POLICY },
    ]);
    expect(merged.catalog.find((entry) => entry.id === 'p/opus')?.unavailable).toEqual(POLICY);
    expect(merged.catalog.find((entry) => entry.id === 'p/new')?.unavailable).toEqual(POLICY);
  });

  it('drops a saved unavailable marker when the live entry has none', () => {
    const base = profile({
      id: 'p',
      catalog: [{ id: 'p/opus', canonical: 'claude-opus-4.1', unavailable: POLICY }],
    });
    const merged = mergeDiscoveredCatalog(base, [{ id: 'p/opus' }]);
    expect(merged.catalog.find((entry) => entry.id === 'p/opus')).not.toHaveProperty('unavailable');
  });

  it('refetches when the adapter cache scope changes', async () => {
    const base = profile({ id: 'fake-provider' });
    let scope = 1;
    const adapter = { ...fakeAdapter({ fetch: async () => [{ id: 'fake-provider/new' }] }), cacheScope: () => scope };
    const service = new ModelDiscoveryService();
    service.registerAdapter(adapter);
    await service.resolveCatalog(base, undefined);
    await service.resolveCatalog(base, undefined);
    expect(adapter.fetch).toHaveBeenCalledTimes(1);
    scope = 2;
    await service.resolveCatalog(base, undefined);
    expect(adapter.fetch).toHaveBeenCalledTimes(2);
  });
});
