// Discovery adapter for OpenAI-compatible model-list endpoints: remote
// OpenAI-compatible services and local servers such as LM Studio, llama.cpp
// server, and vLLM, all of which serve a `GET /v1/models` (or equivalent)
// endpoint returning the OpenAI `{ data: [{ id }] }` list shape.
//
// A profile only reaches this adapter when it explicitly opts in via
// `modelDiscovery.kind === 'openai-compatible'` (see
// packages/protocol/src/providers.ts). Compatibility is never inferred from
// `baseUrl`, the harness list, or the preset id: a wrong guess means sending
// a request to an endpoint that never asked for it.

import type { CatalogDiscoveryAdapter, DiscoveredCatalogEntry } from '../model-discovery.js';

/** Name under which this adapter is registered and cached. */
export const OPENAI_COMPATIBLE_ADAPTER_NAME = 'openai-compatible';

/** API version path segment used by the OpenAI models endpoint. */
const OPENAI_API_VERSION_SEGMENT = 'v1';

/** Path segment for the model-list endpoint under the API version. */
const OPENAI_MODELS_SEGMENT = 'models';

/** `v1/models`, joined under a profile's base URL when no override is given. */
const DEFAULT_MODELS_PATH = `${OPENAI_API_VERSION_SEGMENT}/${OPENAI_MODELS_SEGMENT}`;

/** Suffix a base URL may already end with, so it is not doubled. */
const API_VERSION_SUFFIX = `/${OPENAI_API_VERSION_SEGMENT}`;

/**
 * The URL this adapter fetches for `profile`: the explicit
 * `modelDiscovery.url` override when set, otherwise `baseUrl` joined with
 * `/v1/models`. Handles a trailing slash on `baseUrl` and a `baseUrl` that
 * already ends in `/v1`, so the result is never `/v1/v1/models`.
 */
export function buildOpenAiCompatibleModelsUrl(baseUrl: string, overrideUrl?: string): string {
  if (overrideUrl !== undefined && overrideUrl.trim() !== '') return overrideUrl.trim();

  const trimmedBase = baseUrl.replace(/\/+$/, '');
  if (trimmedBase.endsWith(API_VERSION_SUFFIX)) {
    return `${trimmedBase}/${OPENAI_MODELS_SEGMENT}`;
  }
  return `${trimmedBase}/${DEFAULT_MODELS_PATH}`;
}

/** Shape of one entry in an OpenAI-style model list. Extra fields are ignored. */
interface OpenAiModelListEntry {
  id?: unknown;
  [key: string]: unknown;
}

/** Shape of an OpenAI-style `GET /v1/models` response body. */
interface OpenAiModelListResponse {
  object?: unknown;
  data?: unknown;
}

function parseOpenAiModelList(body: unknown): DiscoveredCatalogEntry[] {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new Error('OpenAI-compatible model list response is not an object.');
  }
  const { data } = body as OpenAiModelListResponse;
  if (!Array.isArray(data)) {
    throw new Error('OpenAI-compatible model list response has no data array.');
  }

  const seen = new Set<string>();
  const entries: DiscoveredCatalogEntry[] = [];
  for (const item of data as OpenAiModelListEntry[]) {
    if (typeof item !== 'object' || item === null) continue;
    const { id } = item;
    if (typeof id !== 'string' || id.trim() === '') continue;
    if (seen.has(id)) continue;
    seen.add(id);
    entries.push({ id });
  }
  return entries;
}

/**
 * Discovers a profile's live catalog from an OpenAI-compatible model-list
 * endpoint. Requires no credential, since most local servers (LM Studio,
 * llama.cpp server, vLLM) run unauthenticated; when a credential is
 * available (e.g. a LiteLLM proxy in front of one), it is sent as a bearer
 * token.
 *
 * Sets no `canonical` on any entry: these servers give no cross-provider
 * model identity, so ModelDiscoveryService's scoped-canonical policy (see
 * mergeDiscoveredCatalog in model-discovery.ts) applies uniformly. Sets no
 * `displayName`, since the OpenAI list shape carries no display-name field.
 */
export const openAiCompatibleDiscoveryAdapter: CatalogDiscoveryAdapter = {
  name: OPENAI_COMPATIBLE_ADAPTER_NAME,
  requiresCredential: false,
  handles(profile) {
    return profile.modelDiscovery?.kind === 'openai-compatible';
  },
  async fetch({ profile, credential, fetchImpl, signal }) {
    const url = buildOpenAiCompatibleModelsUrl(profile.baseUrl, profile.modelDiscovery?.url);
    const headers: Record<string, string> =
      credential !== undefined && credential !== '' ? { Authorization: `Bearer ${credential}` } : {};

    const response = await fetchImpl(url, { headers, signal });
    if (!response.ok) {
      throw new Error(`OpenAI-compatible model list request failed with status ${response.status}.`);
    }
    const body = await response.json();
    return parseOpenAiModelList(body);
  },
};
