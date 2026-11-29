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

import type { ProviderProfile } from '@sessionplane/protocol';
import { baseUrlFor, isValidContextLength } from '@sessionplane/protocol';

import { DiscoveryError, type CatalogDiscoveryAdapter, type DiscoveredCatalogEntry } from '../model-discovery.js';

/** Name under which this adapter is registered and cached. */
export const OPENAI_COMPATIBLE_ADAPTER_NAME = 'openai-compatible';

/** Path segment for the model-list endpoint under the API version. */
const OPENAI_MODELS_SEGMENT = 'models';

/** Regex matching a version path segment: /v followed by one or more digits, case-insensitive. */
const API_VERSION_PATTERN = /\/v\d+$/i;

/**
 * The URL this adapter fetches for `profile`: the explicit
 * `modelDiscovery.url` override when set, otherwise the OpenAI-compatible
 * endpoint (codex harness base) joined with `/models` or `/v1/models`.
 *
 * If the base path already ends in a version segment like `/v1` or `/v4`,
 * appends `/models`. Otherwise appends `/v1/models`.
 *
 * Uses the WHATWG URL class for robust URL parsing and construction.
 */
export function buildOpenAiCompatibleModelsUrl(profile: ProviderProfile, overrideUrl?: string): string {
  if (overrideUrl !== undefined && overrideUrl.trim() !== '') return overrideUrl.trim();

  const baseUrl = baseUrlFor(profile, 'codex');
  const url = new URL(baseUrl);

  // Trim trailing slashes from the pathname, then check for version segment.
  const pathname = url.pathname.replace(/\/+$/, '');
  if (API_VERSION_PATTERN.test(pathname)) {
    url.pathname = pathname + '/' + OPENAI_MODELS_SEGMENT;
  } else {
    url.pathname = pathname + '/v1/' + OPENAI_MODELS_SEGMENT;
  }

  return url.toString();
}

/**
 * Field under which vLLM's model list reports a model's context window in
 * tokens. The OpenAI list shape itself defines no context or pricing field,
 * and no other documented server reports pricing, so pricing is never read.
 */
const VLLM_CONTEXT_LENGTH_FIELD = 'max_model_len';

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
    const contextLength = item[VLLM_CONTEXT_LENGTH_FIELD];
    entries.push({ id, ...(isValidContextLength(contextLength) ? { contextLength } : {}) });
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
 *
 * Sends Authorization header only when the request URL's origin (scheme, host,
 * port) matches the origin of `profile.baseUrl` or any value in
 * `profile.harnessBaseUrl`. For an override URL on another origin, no
 * Authorization header is sent. This prevents a profile's credential from being
 * transmitted to hosts that the profile was never configured to use.
 */
export const openAiCompatibleDiscoveryAdapter: CatalogDiscoveryAdapter = {
  name: OPENAI_COMPATIBLE_ADAPTER_NAME,
  requiresCredential: false,
  handles(profile) {
    return profile.modelDiscovery?.kind === 'openai-compatible';
  },
  async fetch({ profile, credential, fetchImpl, signal }) {
    const url = buildOpenAiCompatibleModelsUrl(profile, profile.modelDiscovery?.url);

    // Determine whether to send the credential as Authorization header.
    // Only send it if the URL's origin matches baseUrl or a harnessBaseUrl.
    let shouldSendAuth = false;
    if (!profile.noAuth && credential !== undefined && credential !== '') {
      try {
        const requestUrl = new URL(url);
        const requestOrigin = requestUrl.origin;

        // Check baseUrl origin
        const baseUrlObj = new URL(profile.baseUrl);
        if (baseUrlObj.origin === requestOrigin) {
          shouldSendAuth = true;
        }

        // Check harnessBaseUrl origins
        if (!shouldSendAuth && profile.harnessBaseUrl) {
          for (const harnessUrl of Object.values(profile.harnessBaseUrl)) {
            const harnessUrlObj = new URL(harnessUrl);
            if (harnessUrlObj.origin === requestOrigin) {
              shouldSendAuth = true;
              break;
            }
          }
        }
      } catch {
        // If URL parsing fails, don't send auth as a safety measure
        shouldSendAuth = false;
      }
    }

    const headers: Record<string, string> = shouldSendAuth
      ? { Authorization: `Bearer ${credential}` }
      : {};

    const response = await fetchImpl(url, { headers, signal, redirect: 'error' });
    if (!response.ok) {
      throw new DiscoveryError(response.status === 401 || response.status === 403 ? 'auth' : response.status === 404 || response.status === 405 ? 'unsupported' : 'unavailable');
    }
    const body = await response.json();
    return parseOpenAiModelList(body);
  },
};
