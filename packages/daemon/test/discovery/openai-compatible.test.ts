import { describe, expect, it } from 'vitest';

import type { ProviderProfile } from '@sessionplane/protocol';

import { ModelDiscoveryService } from '../../src/model-discovery.js';
import {
  buildOpenAiCompatibleModelsUrl,
  openAiCompatibleDiscoveryAdapter,
} from '../../src/discovery/openai-compatible.js';

function profile(overrides: Partial<ProviderProfile> & { id: string }): ProviderProfile {
  return {
    displayName: overrides.id,
    baseUrl: 'http://localhost:1234',
    harnesses: ['claude'],
    credentialEnvVar: 'LOCAL_API_KEY',
    catalog: [{ id: 'local/model', canonical: 'claude-opus-4.1' }],
    primaryModel: 'local/model',
    subagentModel: 'local/model',
    modelDiscovery: { kind: 'openai-compatible' },
    ...overrides,
  };
}

function jsonResponse(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body };
}

describe('buildOpenAiCompatibleModelsUrl', () => {
  it('joins a bare base URL with /v1/models', () => {
    expect(buildOpenAiCompatibleModelsUrl(profile({ id: 'p1', baseUrl: 'http://localhost:1234' }))).toBe(
      'http://localhost:1234/v1/models',
    );
  });

  it('strips a trailing slash before joining', () => {
    expect(buildOpenAiCompatibleModelsUrl(profile({ id: 'p1', baseUrl: 'http://localhost:1234/' }))).toBe(
      'http://localhost:1234/v1/models',
    );
  });

  it('does not double the /v1 segment when baseUrl already ends in /v1', () => {
    expect(buildOpenAiCompatibleModelsUrl(profile({ id: 'p1', baseUrl: 'http://localhost:1234/v1' }))).toBe(
      'http://localhost:1234/v1/models',
    );
  });

  it('does not double /v1 when baseUrl ends in /v1/', () => {
    expect(buildOpenAiCompatibleModelsUrl(profile({ id: 'p1', baseUrl: 'http://localhost:1234/v1/' }))).toBe(
      'http://localhost:1234/v1/models',
    );
  });

  it('handles uppercase /V1 version segment', () => {
    expect(buildOpenAiCompatibleModelsUrl(profile({ id: 'p1', baseUrl: 'http://localhost:1234/V1' }))).toBe(
      'http://localhost:1234/V1/models',
    );
  });

  it('handles /v4 version segment', () => {
    expect(buildOpenAiCompatibleModelsUrl(profile({ id: 'p1', baseUrl: 'http://localhost:1234/v4' }))).toBe(
      'http://localhost:1234/v4/models',
    );
  });

  it('uses harnessBaseUrl.codex when available (Z.ai-style split routes)', () => {
    expect(
      buildOpenAiCompatibleModelsUrl(
        profile({
          id: 'p1',
          baseUrl: 'https://api.z.ai/api/anthropic',
          harnessBaseUrl: { codex: 'https://api.z.ai/api/paas/v4' },
        }),
      ),
    ).toBe('https://api.z.ai/api/paas/v4/models');
  });

  it('preserves query string on the base URL', () => {
    expect(buildOpenAiCompatibleModelsUrl(profile({ id: 'p1', baseUrl: 'http://localhost:1234?key=value' }))).toBe(
      'http://localhost:1234/v1/models?key=value',
    );
  });

  it('handles path prefix on base URL', () => {
    expect(buildOpenAiCompatibleModelsUrl(profile({ id: 'p1', baseUrl: 'http://localhost:4000/litellm' }))).toBe(
      'http://localhost:4000/litellm/v1/models',
    );
  });

  it('prefers an explicit override URL over the derived one', () => {
    expect(
      buildOpenAiCompatibleModelsUrl(
        profile({ id: 'p1', baseUrl: 'http://localhost:1234' }),
        'http://localhost:9999/custom/models',
      ),
    ).toBe('http://localhost:9999/custom/models');
  });

  it('ignores a blank override URL and derives one instead', () => {
    expect(
      buildOpenAiCompatibleModelsUrl(profile({ id: 'p1', baseUrl: 'http://localhost:1234' }), '   '),
    ).toBe('http://localhost:1234/v1/models');
  });
});

describe('openAiCompatibleDiscoveryAdapter', () => {
  it('handles only a profile with modelDiscovery.kind openai-compatible', () => {
    const withDiscovery = profile({ id: 'p1' });
    const without = profile({ id: 'p2', modelDiscovery: undefined });
    expect(openAiCompatibleDiscoveryAdapter.handles(withDiscovery)).toBe(true);
    expect(openAiCompatibleDiscoveryAdapter.handles(without)).toBe(false);
  });

  it('requires no credential', () => {
    expect(openAiCompatibleDiscoveryAdapter.requiresCredential).toBe(false);
  });

  it('parses a LiteLLM-style response', async () => {
    const fetchImpl = async () =>
      jsonResponse({
        object: 'list',
        data: [
          { id: 'gpt-4o', object: 'model', owned_by: 'litellm' },
          { id: 'claude-3-5-sonnet', object: 'model', owned_by: 'litellm' },
        ],
      });
    const entries = await openAiCompatibleDiscoveryAdapter.fetch({
      profile: profile({ id: 'litellm' }),
      credential: undefined,
      fetchImpl,
      signal: new AbortController().signal,
    });
    expect(entries).toEqual([{ id: 'gpt-4o' }, { id: 'claude-3-5-sonnet' }]);
  });

  it('parses an LM Studio / llama.cpp-style response with extra fields', async () => {
    const fetchImpl = async () =>
      jsonResponse({
        object: 'list',
        data: [
          {
            id: 'lmstudio-community/Meta-Llama-3-8B-Instruct-GGUF',
            object: 'model',
            owned_by: 'organization_owner',
            created: 1_700_000_000,
          },
        ],
      });
    const entries = await openAiCompatibleDiscoveryAdapter.fetch({
      profile: profile({ id: 'lmstudio' }),
      credential: undefined,
      fetchImpl,
      signal: new AbortController().signal,
    });
    expect(entries).toEqual([{ id: 'lmstudio-community/Meta-Llama-3-8B-Instruct-GGUF' }]);
  });

  it('parses a vLLM-style response', async () => {
    const fetchImpl = async () =>
      jsonResponse({
        object: 'list',
        data: [
          {
            id: 'meta-llama/Llama-3.1-8B-Instruct',
            object: 'model',
            root: 'meta-llama/Llama-3.1-8B-Instruct',
            max_model_len: 131072,
          },
        ],
      });
    const entries = await openAiCompatibleDiscoveryAdapter.fetch({
      profile: profile({ id: 'vllm' }),
      credential: undefined,
      fetchImpl,
      signal: new AbortController().signal,
    });
    expect(entries).toEqual([{ id: 'meta-llama/Llama-3.1-8B-Instruct', contextLength: 131072 }]);
  });

  it('sends an Authorization bearer header when a credential is given', async () => {
    let receivedHeaders: Record<string, string> | undefined;
    const fetchImpl = async (_url: string, init?: { headers?: Record<string, string> }) => {
      receivedHeaders = init?.headers;
      return jsonResponse({ data: [{ id: 'proxied-model' }] });
    };
    await openAiCompatibleDiscoveryAdapter.fetch({
      profile: profile({ id: 'proxy' }),
      credential: 'sk-secret',
      fetchImpl,
      signal: new AbortController().signal,
    });
    expect(receivedHeaders).toEqual({ Authorization: 'Bearer sk-secret' });
  });

  it('sends no Authorization header when no credential is given', async () => {
    let receivedHeaders: Record<string, string> | undefined;
    const fetchImpl = async (_url: string, init?: { headers?: Record<string, string> }) => {
      receivedHeaders = init?.headers;
      return jsonResponse({ data: [{ id: 'local-model' }] });
    };
    await openAiCompatibleDiscoveryAdapter.fetch({
      profile: profile({ id: 'local' }),
      credential: undefined,
      fetchImpl,
      signal: new AbortController().signal,
    });
    expect(receivedHeaders).toEqual({});
  });

  it('sends Authorization header for override URL on the same origin as baseUrl', async () => {
    let receivedHeaders: Record<string, string> | undefined;
    const fetchImpl = async (_url: string, init?: { headers?: Record<string, string> }) => {
      receivedHeaders = init?.headers;
      return jsonResponse({ data: [{ id: 'model' }] });
    };
    await openAiCompatibleDiscoveryAdapter.fetch({
      profile: profile({
        id: 'sameOrigin',
        baseUrl: 'http://localhost:8080/api',
        modelDiscovery: { kind: 'openai-compatible', url: 'http://localhost:8080/models' },
      }),
      credential: 'secret-key',
      fetchImpl,
      signal: new AbortController().signal,
    });
    expect(receivedHeaders).toEqual({ Authorization: 'Bearer secret-key' });
  });

  it('sends Authorization header for override URL matching a harnessBaseUrl origin', async () => {
    let receivedHeaders: Record<string, string> | undefined;
    const fetchImpl = async (_url: string, init?: { headers?: Record<string, string> }) => {
      receivedHeaders = init?.headers;
      return jsonResponse({ data: [{ id: 'model' }] });
    };
    await openAiCompatibleDiscoveryAdapter.fetch({
      profile: profile({
        id: 'harnessOrigin',
        baseUrl: 'https://api.z.ai/api/anthropic',
        harnessBaseUrl: { codex: 'https://api.z.ai/api/paas/v4' },
        modelDiscovery: { kind: 'openai-compatible', url: 'https://api.z.ai/api/paas/v4/models' },
      }),
      credential: 'secret-key',
      fetchImpl,
      signal: new AbortController().signal,
    });
    expect(receivedHeaders).toEqual({ Authorization: 'Bearer secret-key' });
  });

  it('does not send Authorization header for override URL on a foreign origin', async () => {
    let receivedHeaders: Record<string, string> | undefined;
    const fetchImpl = async (_url: string, init?: { headers?: Record<string, string> }) => {
      receivedHeaders = init?.headers;
      return jsonResponse({ data: [{ id: 'model' }] });
    };
    await openAiCompatibleDiscoveryAdapter.fetch({
      profile: profile({
        id: 'foreignOrigin',
        baseUrl: 'http://localhost:8080',
        modelDiscovery: { kind: 'openai-compatible', url: 'http://example.com/models' },
      }),
      credential: 'secret-key',
      fetchImpl,
      signal: new AbortController().signal,
    });
    expect(receivedHeaders).toEqual({});
  });

  it('throws on a body with no data array, so the core falls back', async () => {
    const fetchImpl = async () => jsonResponse({ object: 'list' });
    await expect(
      openAiCompatibleDiscoveryAdapter.fetch({
        profile: profile({ id: 'broken' }),
        credential: undefined,
        fetchImpl,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow();
  });

  it('throws on a non-object body', async () => {
    const fetchImpl = async () => jsonResponse('not an object');
    await expect(
      openAiCompatibleDiscoveryAdapter.fetch({
        profile: profile({ id: 'broken' }),
        credential: undefined,
        fetchImpl,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow();
  });

  it('throws on a non-OK response', async () => {
    const fetchImpl = async () => jsonResponse({}, false, 503);
    await expect(
      openAiCompatibleDiscoveryAdapter.fetch({
        profile: profile({ id: 'down' }),
        credential: undefined,
        fetchImpl,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow();
  });

  it('skips items with a missing, non-string, or empty id', async () => {
    const fetchImpl = async () =>
      jsonResponse({
        data: [
          { id: 'good-model' },
          { id: '' },
          { id: '   ' },
          { id: 123 },
          {},
          { name: 'no id field' },
        ],
      });
    const entries = await openAiCompatibleDiscoveryAdapter.fetch({
      profile: profile({ id: 'mixed' }),
      credential: undefined,
      fetchImpl,
      signal: new AbortController().signal,
    });
    expect(entries).toEqual([{ id: 'good-model' }]);
  });

  it('dedupes repeated ids', async () => {
    const fetchImpl = async () =>
      jsonResponse({ data: [{ id: 'dup-model' }, { id: 'dup-model' }, { id: 'other-model' }] });
    const entries = await openAiCompatibleDiscoveryAdapter.fetch({
      profile: profile({ id: 'dup' }),
      credential: undefined,
      fetchImpl,
      signal: new AbortController().signal,
    });
    expect(entries).toEqual([{ id: 'dup-model' }, { id: 'other-model' }]);
  });

  it('uses the profile baseUrl to build the request URL when no override is set', async () => {
    let requestedUrl: string | undefined;
    const fetchImpl = async (url: string) => {
      requestedUrl = url;
      return jsonResponse({ data: [] });
    };
    await openAiCompatibleDiscoveryAdapter.fetch({
      profile: profile({ id: 'urltest', baseUrl: 'http://localhost:8080/v1' }),
      credential: undefined,
      fetchImpl,
      signal: new AbortController().signal,
    });
    expect(requestedUrl).toBe('http://localhost:8080/v1/models');
  });

  it('uses modelDiscovery.url when set instead of deriving one', async () => {
    let requestedUrl: string | undefined;
    const fetchImpl = async (url: string) => {
      requestedUrl = url;
      return jsonResponse({ data: [] });
    };
    await openAiCompatibleDiscoveryAdapter.fetch({
      profile: profile({
        id: 'override',
        baseUrl: 'http://localhost:8080',
        modelDiscovery: { kind: 'openai-compatible', url: 'http://localhost:9090/models' },
      }),
      credential: undefined,
      fetchImpl,
      signal: new AbortController().signal,
    });
    expect(requestedUrl).toBe('http://localhost:9090/models');
  });
});

describe('openAiCompatibleDiscoveryAdapter through ModelDiscoveryService', () => {
  it('merges discovered ids with scoped canonicals for an opted-in profile', async () => {
    const base = profile({ id: 'opted-in' });
    const fetchImpl = async () =>
      jsonResponse({ data: [{ id: 'local/model' }, { id: 'local/new-model' }] });
    const service = new ModelDiscoveryService({ fetchImpl });
    service.registerAdapter(openAiCompatibleDiscoveryAdapter);

    const resolved = await service.resolveCatalog(base, undefined);
    expect(resolved.catalog).toContainEqual({
      id: 'local/model',
      canonical: 'claude-opus-4.1',
    });
    expect(resolved.catalog).toContainEqual({
      id: 'local/new-model',
      canonical: 'opted-in:local/new-model',
      displayName: undefined,
    });
  });

  it('returns a profile without modelDiscovery unchanged and never fetches', async () => {
    const base = profile({ id: 'no-discovery', modelDiscovery: undefined });
    let called = false;
    const fetchImpl = async () => {
      called = true;
      return jsonResponse({ data: [] });
    };
    const service = new ModelDiscoveryService({ fetchImpl });
    service.registerAdapter(openAiCompatibleDiscoveryAdapter);

    const resolved = await service.resolveCatalog(base, undefined);
    expect(resolved).toEqual(base);
    expect(called).toBe(false);
  });
});
