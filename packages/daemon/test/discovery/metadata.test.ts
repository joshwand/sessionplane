import { describe, expect, it } from 'vitest';
import { OPENROUTER_PRESET, type ProviderProfile } from '@sessionplane/protocol';
import { ModelDiscoveryService, type DiscoveryFetch } from '../../src/model-discovery.js';
import { openRouterDiscoveryAdapter } from '../../src/discovery/openrouter.js';
import { openAiCompatibleDiscoveryAdapter } from '../../src/discovery/openai-compatible.js';

const profile = (overrides: Partial<ProviderProfile> = {}): ProviderProfile => ({ ...OPENROUTER_PRESET, ...overrides });
const response = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

async function discover(data: unknown[], p: ProviderProfile = profile()) {
  const fetchImpl: DiscoveryFetch = async () => response({ data });
  const discovery = new ModelDiscoveryService({ fetchImpl });
  discovery.registerAdapter(openRouterDiscoveryAdapter);
  discovery.registerAdapter(openAiCompatibleDiscoveryAdapter);
  return (await discovery.resolveCatalogDetailed(p, undefined)).profile.catalog;
}

describe('discovery metadata', () => {
  it('converts OpenRouter per-token USD prices to per-million prices and keeps context length', async () => {
    const catalog = await discover([
      { id: 'vendor/priced', context_length: 200000, pricing: { prompt: '0.000003', completion: '0.000015' } },
      { id: 'vendor/free', context_length: 8192, pricing: { prompt: '0', completion: '0' } },
    ]);
    expect(catalog.find((e) => e.id === 'vendor/priced')).toMatchObject({
      contextLength: 200000,
      pricing: { inputPerMillionTokens: 3, outputPerMillionTokens: 15 },
    });
    expect(catalog.find((e) => e.id === 'vendor/free')).toMatchObject({
      contextLength: 8192,
      pricing: { inputPerMillionTokens: 0, outputPerMillionTokens: 0 },
    });
  });

  it('omits absent metadata and never estimates it', async () => {
    const entry = (await discover([{ id: 'vendor/bare' }])).find((e) => e.id === 'vendor/bare')!;
    expect(entry).not.toHaveProperty('contextLength');
    expect(entry).not.toHaveProperty('pricing');
  });

  it.each([
    ['non-numeric', { context_length: '200k', pricing: { prompt: 'abc', completion: '0.1' } }],
    ['negative', { context_length: -1, pricing: { prompt: '-1', completion: '-1' } }],
    ['NaN and empty', { context_length: NaN, pricing: { prompt: 'NaN', completion: '' } }],
    ['numeric prices instead of strings', { context_length: 0, pricing: { prompt: 0.1, completion: 0.2 } }],
    ['one price missing', { pricing: { prompt: '0.000001' } }],
    ['pricing not an object', { pricing: 'free' }],
  ])('omits %s metadata', async (_label, extra) => {
    const entry = (await discover([{ id: 'vendor/bad', ...extra }])).find((e) => e.id === 'vendor/bad')!;
    expect(entry).not.toHaveProperty('contextLength');
    expect(entry).not.toHaveProperty('pricing');
  });

  it('adds discovered metadata to a shipped entry and leaves other shipped entries valid without it', async () => {
    const [first, second] = OPENROUTER_PRESET.catalog;
    const catalog = await discover([
      { id: first!.id, context_length: 1000, pricing: { prompt: '0.000001', completion: '0.000002' } },
    ]);
    expect(catalog.find((e) => e.id === first!.id)).toMatchObject({
      canonical: first!.canonical,
      contextLength: 1000,
      pricing: { inputPerMillionTokens: 1, outputPerMillionTokens: 2 },
    });
    expect(catalog.find((e) => e.id === second!.id)).toEqual(second);
  });

  it('reads only max_model_len from OpenAI-compatible lists and ignores pricing', async () => {
    const custom = profile({ modelDiscovery: { kind: 'openai-compatible', url: 'https://custom.example/models' } });
    const catalog = await discover([
      { id: 'local/a', max_model_len: 32768, pricing: { prompt: '1', completion: '1' }, context_length: 5 },
      { id: 'local/b', max_model_len: -4 },
      { id: 'local/c', max_model_len: '4096' },
      { id: 'local/d' },
    ], custom);
    expect(catalog.find((e) => e.id === 'local/a')).toMatchObject({ contextLength: 32768 });
    expect(catalog.find((e) => e.id === 'local/a')).not.toHaveProperty('pricing');
    for (const id of ['local/b', 'local/c', 'local/d']) {
      expect(catalog.find((e) => e.id === id)).not.toHaveProperty('contextLength');
    }
  });

  it('prefers discovered metadata over differing values on the existing entry', async () => {
    const existing = profile({ catalog: [{ id: 'vendor/x', canonical: 'x', contextLength: 4000, pricing: { inputPerMillionTokens: 9, outputPerMillionTokens: 9 } }] });
    const catalog = await discover([
      { id: 'vendor/x', context_length: 1000, pricing: { prompt: '0.000001', completion: '0.000002' } },
    ], existing);
    expect(catalog.find((e) => e.id === 'vendor/x')).toMatchObject({
      canonical: 'x',
      contextLength: 1000,
      pricing: { inputPerMillionTokens: 1, outputPerMillionTokens: 2 },
    });
  });

  it('keeps existing metadata when the discovered entry lacks that field', async () => {
    const existing = profile({ catalog: [{ id: 'vendor/x', canonical: 'x', contextLength: 4000, pricing: { inputPerMillionTokens: 9, outputPerMillionTokens: 9 } }] });
    const catalog = await discover([{ id: 'vendor/x' }], existing);
    expect(catalog.find((e) => e.id === 'vendor/x')).toMatchObject({
      contextLength: 4000,
      pricing: { inputPerMillionTokens: 9, outputPerMillionTokens: 9 },
    });
  });

  it('combines existing pricing with a discovered context length', async () => {
    const existing = profile({ catalog: [{ id: 'vendor/x', canonical: 'x', pricing: { inputPerMillionTokens: 9, outputPerMillionTokens: 9 } }] });
    const catalog = await discover([{ id: 'vendor/x', context_length: 1000 }], existing);
    expect(catalog.find((e) => e.id === 'vendor/x')).toEqual({
      id: 'vendor/x',
      canonical: 'x',
      contextLength: 1000,
      pricing: { inputPerMillionTokens: 9, outputPerMillionTokens: 9 },
    });
  });

  it('rounds scaled OpenRouter prices to exact per-million values', async () => {
    const catalog = await discover([
      { id: 'vendor/rounded', pricing: { prompt: '0.0000001', completion: '0.000003' } },
    ]);
    expect(catalog.find((e) => e.id === 'vendor/rounded')).toMatchObject({
      pricing: { inputPerMillionTokens: 0.1, outputPerMillionTokens: 3 },
    });
  });
});
