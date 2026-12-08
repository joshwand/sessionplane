import { describe, expect, it } from 'vitest';

import { COPILOT_INFERENCE_PRESET, OPENROUTER_PRESET } from '@sessionplane/protocol';

import { CopilotApiError, type CapiModel, type CopilotApiClient, type RefusedModel } from '../src/copilot-capi.js';
import { createCopilotDiscoveryAdapter } from '../src/discovery/copilot.js';
import { DiscoveryError, ModelDiscoveryService, type DiscoveryFetch } from '../src/model-discovery.js';

const noFetch: DiscoveryFetch = async () => { throw new Error('unused'); };
const POLICY = { code: 'policy-disabled', message: 'Disabled by your Copilot plan or policy' };
const REFUSED = { code: 'model_not_available_for_integrator', message: 'Not available' };

function fakeClient(models: CapiModel[], refused: RefusedModel[] = [], revision = { value: 1 }) {
  const calls = { catalog: 0 };
  const client = {
    getCatalog: async () => { calls.catalog += 1; return models; },
    refusedModels: () => refused,
    catalogRevision: () => revision.value,
  } as unknown as CopilotApiClient;
  return { client, calls, revision };
}

function failingClient(error: unknown): CopilotApiClient {
  return {
    getCatalog: async () => { throw error; },
    refusedModels: () => [],
    catalogRevision: () => 0,
  } as unknown as CopilotApiClient;
}

function model(id: string, extra: Partial<CapiModel> = {}): CapiModel {
  return { id, displayName: id, policyState: 'enabled', enabled: true, ...extra };
}

function run(adapter: ReturnType<typeof createCopilotDiscoveryAdapter>) {
  return adapter.fetch({
    profile: COPILOT_INFERENCE_PRESET, credential: undefined, fetchImpl: noFetch, signal: new AbortController().signal,
  });
}

describe('createCopilotDiscoveryAdapter', () => {
  it('handles only the copilot-proxy transport and needs no credential', () => {
    const adapter = createCopilotDiscoveryAdapter(() => undefined);
    expect(adapter.handles(COPILOT_INFERENCE_PRESET)).toBe(true);
    expect(adapter.handles(OPENROUTER_PRESET)).toBe(false);
    expect(adapter.requiresCredential).toBe(false);
  });

  it('maps ids to dashed form with display names and USD plus credit pricing', async () => {
    const { client } = fakeClient([model('claude-haiku-4.5', {
      displayName: 'Claude Haiku 4.5',
      creditPricing: { inputPerMillionTokens: 100, outputPerMillionTokens: 500, cacheReadPerMillionTokens: 10 },
    })]);
    expect(await run(createCopilotDiscoveryAdapter(() => client))).toEqual([{
      id: 'claude-haiku-4-5',
      displayName: 'Claude Haiku 4.5',
      pricing: {
        inputPerMillionTokens: 1,
        outputPerMillionTokens: 5,
        credits: { inputPerMillionTokens: 100, outputPerMillionTokens: 500, cacheReadPerMillionTokens: 10 },
      },
    }]);
  });

  it('marks disabled models unavailable, appends refused-only models, and orders enabled first', async () => {
    const { client } = fakeClient(
      [
        model('claude-opus-4.5', { enabled: false, policyState: 'disabled', unavailable: POLICY }),
        model('claude-sonnet-4.5'),
        model('claude-refused-1', { enabled: false, unavailable: REFUSED }),
      ],
      [
        { id: 'claude-refused-1', unavailable: REFUSED },
        { id: 'claude-ghost-9.1', unavailable: REFUSED },
      ],
    );
    const entries = await run(createCopilotDiscoveryAdapter(() => client));
    expect(entries.map((entry) => entry.id)).toEqual([
      'claude-sonnet-4-5', 'claude-opus-4-5', 'claude-refused-1', 'claude-ghost-9-1',
    ]);
    expect(entries.map((entry) => entry.unavailable)).toEqual([undefined, POLICY, REFUSED, REFUSED]);
  });

  it('throws unavailable with no client, auth when signed out, unavailable on other errors', async () => {
    await expect(run(createCopilotDiscoveryAdapter(() => undefined))).rejects.toMatchObject({ code: 'unavailable' });
    await expect(run(createCopilotDiscoveryAdapter(() => failingClient(new CopilotApiError('signed-out', 'x')))))
      .rejects.toMatchObject({ code: 'auth' });
    const error = await run(createCopilotDiscoveryAdapter(() => failingClient(new Error('boom')))).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DiscoveryError);
    expect(error).toMatchObject({ code: 'unavailable' });
  });

  it('reports the client catalog revision as the cache scope', () => {
    const { client, revision } = fakeClient([]);
    const adapter = createCopilotDiscoveryAdapter(() => client);
    expect(adapter.cacheScope?.(COPILOT_INFERENCE_PRESET)).toBe(1);
    revision.value = 2;
    expect(adapter.cacheScope?.(COPILOT_INFERENCE_PRESET)).toBe(2);
  });

  it('refetches through the service only when the revision changes, with no credential', async () => {
    const { client, calls, revision } = fakeClient([model('claude-haiku-4.5')]);
    const service = new ModelDiscoveryService();
    service.registerAdapter(createCopilotDiscoveryAdapter(() => client));
    expect((await service.resolveCatalogDetailed(COPILOT_INFERENCE_PRESET, undefined)).source).toBe('live');
    expect((await service.resolveCatalogDetailed(COPILOT_INFERENCE_PRESET, undefined)).source).toBe('cached');
    revision.value = 2;
    expect((await service.resolveCatalogDetailed(COPILOT_INFERENCE_PRESET, undefined)).source).toBe('live');
    expect(calls.catalog).toBe(2);
  });

  it('clears a stale unavailable marker once live data shows the model enabled', async () => {
    const { client } = fakeClient([model('claude-haiku-4.5')]);
    const saved = {
      ...COPILOT_INFERENCE_PRESET,
      catalog: COPILOT_INFERENCE_PRESET.catalog.map((entry) => ({ ...entry, unavailable: POLICY })),
    };
    const service = new ModelDiscoveryService();
    service.registerAdapter(createCopilotDiscoveryAdapter(() => client));
    const { profile } = await service.resolveCatalogDetailed(saved, undefined);
    expect(profile.catalog.find((entry) => entry.id === 'claude-haiku-4-5')?.unavailable).toBeUndefined();
  });
});
