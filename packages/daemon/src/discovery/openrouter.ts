import { baseUrlFor, isValidContextLength, isValidPrice, type ModelPricing, type ProviderProfile } from '@sessionplane/protocol';

import { DiscoveryError, type CatalogDiscoveryAdapter, type DiscoveredCatalogEntry } from '../model-discovery.js';

const MODELS_URL = 'https://openrouter.ai/api/v1/models';
/** OpenRouter quotes prices in USD per token; catalog pricing is per million tokens. */
const TOKENS_PER_MILLION = 1_000_000;
/** Significant digits kept after scaling a per-token price, which drops binary floating-point noise. */
const PRICE_SIGNIFICANT_DIGITS = 12;

function hasOfficialEndpoints(profile: ProviderProfile): boolean {
  if (profile.modelDiscovery !== undefined || profile.harnesses.length === 0) return false;
  return profile.harnesses.every((harness) => {
    try {
      const url = new URL(baseUrlFor(profile, harness));
      return url.origin === 'https://openrouter.ai'
        && url.pathname.replace(/\/+$/, '') === (harness === 'claude' ? '/api' : '/api/v1')
        && !url.username && !url.password && !url.search && !url.hash;
    } catch { return false; }
  });
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Parses a USD-per-token decimal string; anything else is treated as not reported. */
function pricePerMillion(value: unknown): number | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const perToken = Number(value);
  if (!isValidPrice(perToken)) return undefined;
  const perMillion = Number((perToken * TOKENS_PER_MILLION).toPrecision(PRICE_SIGNIFICANT_DIGITS));
  return isValidPrice(perMillion) ? perMillion : undefined;
}

function parsePricing(value: unknown): ModelPricing | undefined {
  if (!record(value)) return undefined;
  const inputPerMillionTokens = pricePerMillion(value.prompt);
  const outputPerMillionTokens = pricePerMillion(value.completion);
  if (inputPerMillionTokens === undefined || outputPerMillionTokens === undefined) return undefined;
  return { inputPerMillionTokens, outputPerMillionTokens };
}

function parseModels(body: unknown): DiscoveredCatalogEntry[] {
  if (!record(body) || !Array.isArray(body.data)) throw new DiscoveryError('unavailable');
  const entries: DiscoveredCatalogEntry[] = [];
  const seen = new Set<string>();
  for (const item of body.data) {
    if (!record(item) || typeof item.id !== 'string' || !item.id.trim()) continue;
    const id = item.id;
    if (id.startsWith('~') || id.endsWith(':batch') || seen.has(id)) continue;
    const outputs = record(item.architecture) ? item.architecture.output_modalities : undefined;
    // Older responses omit modality metadata; exclude only a known non-text list.
    if (Array.isArray(outputs) && outputs.every((output) => typeof output === 'string') && !outputs.includes('text')) continue;
    seen.add(id);
    const pricing = parsePricing(item.pricing);
    entries.push({
      id,
      ...(typeof item.canonical_slug === 'string' && item.canonical_slug.trim() ? { canonical: item.canonical_slug } : {}),
      ...(typeof item.name === 'string' && item.name.trim() ? { displayName: item.name } : {}),
      ...(isValidContextLength(item.context_length) ? { contextLength: item.context_length } : {}),
      ...(pricing !== undefined ? { pricing } : {}),
    });
  }
  return entries;
}

/** Public catalog: never transmits profile credentials, and rejects redirects. */
export const openRouterDiscoveryAdapter: CatalogDiscoveryAdapter = {
  name: 'openrouter',
  requiresCredential: false,
  handles: hasOfficialEndpoints,
  async fetch({ fetchImpl, signal }) {
    try {
      const response = await fetchImpl(MODELS_URL, { signal, redirect: 'error' });
      if (!response.ok) {
        throw new DiscoveryError(response.status === 401 || response.status === 403 ? 'auth'
          : response.status === 404 || response.status === 405 ? 'unsupported' : 'unavailable');
      }
      return parseModels(await response.json());
    } catch (error) {
      if (error instanceof DiscoveryError) throw error;
      throw new DiscoveryError('unavailable');
    }
  },
};
