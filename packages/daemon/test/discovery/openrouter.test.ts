import { describe, expect, it, vi } from 'vitest';
import { OPENROUTER_PRESET, type ProviderProfile } from '@sessionplane/protocol';
import { ModelDiscoveryService, type DiscoveryFetch } from '../../src/model-discovery.js';
import { openRouterDiscoveryAdapter as adapter } from '../../src/discovery/openrouter.js';
import { openAiCompatibleDiscoveryAdapter } from '../../src/discovery/openai-compatible.js';

const profile = (overrides: Partial<ProviderProfile> = {}): ProviderProfile => ({ ...OPENROUTER_PRESET, ...overrides });
const response = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
function service(fetchImpl: DiscoveryFetch) {
  const discovery = new ModelDiscoveryService({ fetchImpl });
  discovery.registerAdapter(adapter);
  discovery.registerAdapter(openAiCompatibleDiscoveryAdapter);
  return discovery;
}

describe('OpenRouter discovery', () => {
  it('fetches publicly, merges over shipped entries and caches through the core', async () => {
    const shipped = OPENROUTER_PRESET.catalog[0]!;
    const fetch = vi.fn<DiscoveryFetch>(async () => response({ data: [
      { id: shipped.id, canonical_slug: 'different-provider-metadata', name: 'New name' },
      { id: 'vendor/new', canonical_slug: 'vendor/new-20261019', name: 'Vendor: New', architecture: { output_modalities: ['text'] } },
      { id: 'vendor/unknown' },
    ] }));
    const discovery = service(fetch);
    const result = await discovery.resolveCatalogDetailed(profile(), undefined);
    expect(result.source).toBe('live');
    expect(result.profile.catalog).toEqual(expect.arrayContaining([
      shipped,
      { id: 'vendor/new', canonical: 'vendor/new-20261019', displayName: 'Vendor: New' },
      { id: 'vendor/unknown', canonical: 'openrouter:vendor/unknown' },
      OPENROUTER_PRESET.catalog[1],
    ]));
    expect(fetch).toHaveBeenCalledWith('https://openrouter.ai/api/v1/models', {
      signal: expect.any(AbortSignal), redirect: 'error',
    });
    expect((await discovery.resolveCatalogDetailed(profile(), undefined)).source).toBe('cached');
    expect(fetch).toHaveBeenCalledTimes(1);
    await discovery.resolveCatalogDetailed(profile(), 'never-send-this-key');
    expect(fetch.mock.calls[1]).toEqual(['https://openrouter.ai/api/v1/models', {
      signal: expect.any(AbortSignal), redirect: 'error',
    }]);
  });

  it('filters aliases, batch models, duplicate IDs and known non-text outputs', async () => {
    const entries = await adapter.fetch({ profile: profile(), credential: undefined,
      signal: new AbortController().signal, fetchImpl: async () => response({ data: [
        null, [], { id: 1 }, { id: ' ' }, { id: '~alias' }, { id: 'vendor/model:batch' },
        { id: 'image-only', architecture: { output_modalities: ['image'] } },
        { id: 'embedding-only', architecture: { output_modalities: ['embeddings'] } },
        { id: 'text-and-image', architecture: { output_modalities: ['text', 'image'] } },
        { id: 'plain', canonical_slug: 'canonical', name: 'Plain' },
        { id: 'plain', canonical_slug: 'duplicate' }, { id: 'no-metadata', canonical_slug: null, name: '' },
      ] }) });
    expect(entries).toEqual([
      { id: 'text-and-image' }, { id: 'plain', canonical: 'canonical', displayName: 'Plain' }, { id: 'no-metadata' },
    ]);
  });

  it('recognizes effective official endpoints, independently of profile ID', () => {
    expect(adapter.handles(profile())).toBe(true);
    expect(adapter.handles(profile({ id: 'my-router', baseUrl: 'https://openrouter.ai/api/' }))).toBe(true);
    expect(adapter.handles(profile({ harnesses: ['codex'], baseUrl: 'https://openrouter.ai/api/v1', harnessBaseUrl: {} }))).toBe(true);
  });

  it.each([
    { baseUrl: 'https://custom.example/api' },
    { harnessBaseUrl: { codex: 'https://custom.example/v1' } },
    { harnessBaseUrl: { claude: 'https://custom.example/api' } },
    { baseUrl: 'https://openrouter.ai.evil.example/api' },
    { baseUrl: 'http://openrouter.ai/api' },
    { baseUrl: 'https://openrouter.ai/api?key=secret' },
    { baseUrl: 'https://user:user@example.invalid/api' },
    { baseUrl: 'https://openrouter.ai/api#fragment' },
    { baseUrl: 'bad-url' },
    { harnesses: [] },
  ] as Partial<ProviderProfile>[])('does not fetch official catalog for overridden endpoints: %j', async (overrides) => {
    const fetch = vi.fn();
    expect(await service(fetch).resolveCatalogDetailed(profile(overrides), undefined)).toMatchObject({ source: 'fallback', error: 'unsupported' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('honors explicit OpenAI-compatible discovery even at the official endpoint', async () => {
    const fetch = vi.fn<DiscoveryFetch>(async () => response({ data: [{ id: 'custom' }] }));
    const configured = profile({ modelDiscovery: { kind: 'openai-compatible', url: 'https://custom.example/models' } });
    expect(adapter.handles(configured)).toBe(false);
    expect((await service(fetch).resolveCatalogDetailed(configured, undefined)).source).toBe('live');
    expect(fetch.mock.calls[0]?.[0]).toBe('https://custom.example/models');
  });

  it.each([null, [], {}, { data: {} }])('falls back on malformed response %j', async (body) => {
    const result = await service(async () => response(body)).resolveCatalogDetailed(profile(), undefined);
    expect(result).toEqual({ profile: profile(), source: 'fallback', error: 'unavailable' });
  });

  it.each([[401, 'auth'], [403, 'auth'], [404, 'unsupported'], [405, 'unsupported'], [429, 'unavailable'], [500, 'unavailable']] as const)('classifies HTTP %s safely', async (status, error) => {
    const json = vi.fn(async () => ({ error: 'secret provider body' }));
    const result = await service(async () => ({ ok: false, status, json })).resolveCatalogDetailed(profile(), 'secret');
    expect(result).toEqual({ profile: profile(), source: 'fallback', error });
    expect(json).not.toHaveBeenCalled();
  });

  it.each(['network', 'json'])('hides raw %s errors and preserves fallback', async (kind) => {
    const fail = () => { throw new Error('secret endpoint credential'); };
    const fetch: DiscoveryFetch = kind === 'network' ? async () => fail() : async () => ({ ok: true, status: 200, json: async () => fail() });
    expect(await service(fetch).resolveCatalogDetailed(profile(), undefined)).toEqual({ profile: profile(), source: 'fallback', error: 'unavailable' });
  });
});
