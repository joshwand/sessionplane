// Bounded, in-memory provider catalog discovery. Adapter failures preserve the
// manual/shipped catalog and any matching stale successful discovery. Credentials,
// configuration fingerprints and raw provider errors never reach results or logs.

import { createHash } from 'node:crypto';

import { isValidContextLength, parseModelPricing, withCatalogOverrides, type ModelPricing, type ModelUnavailable, type CatalogDiscoveryError, type CatalogDiscoverySource, type ModelCatalogEntry, type ProviderProfile } from '@sessionplane/protocol';

/** How long a fetched catalog is reused before a lookup refetches it. */
export const DISCOVERY_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

/** How long a discovery fetch may run before it is treated as a failure. */
export const DISCOVERY_FETCH_TIMEOUT_MS = 5000;

/** Separator between a profile id and a model id in a profile-scoped canonical name. */
const SCOPED_CANONICAL_SEPARATOR = ':';

/**
 * The canonical name assigned to a model the provider's own metadata does
 * not declare a cross-profile canonical for. Scoping it to the profile
 * means it validates cleanly (see validateProfile in
 * packages/protocol/src/providers.ts) and remains pickable, at the cost of
 * being invisible to cross-profile fallback: nextFallbackEntry (see
 * packages/daemon/src/provider-fallback.ts) skips a profile that cannot
 * translate a model id via a shared canonical name, and a profile-scoped
 * canonical name is by construction not shared with any other profile.
 */
export function scopedCanonical(profileId: string, modelId: string): string {
  return `${profileId}${SCOPED_CANONICAL_SEPARATOR}${modelId}`;
}

/** One model entry as discovered live from a provider's own endpoint. */
export interface DiscoveredCatalogEntry {
  /** The id this profile's endpoint expects. */
  id: string;
  /** Cross-provider canonical name, when the provider's own metadata states one. */
  canonical?: string;
  /** Human label for a picker. */
  displayName?: string;
  /** Context window in tokens, when the provider reports a valid one. */
  contextLength?: number;
  /** Token prices in USD, when the provider reports valid input and output prices. */
  pricing?: ModelPricing;
  /** Set when the provider lists the model but it cannot be used. */
  unavailable?: ModelUnavailable;
}

/**
 * Fetch abstraction discovery adapters call through, so tests can inject a
 * fake without touching global fetch. Matches enough of the Fetch API
 * surface (a URL/init pair in, a Response-shaped object out) for an adapter
 * to build a request and read JSON back; `signal` is how the service imposes
 * its timeout on an adapter that respects AbortSignal, exactly as global
 * fetch does.
 */
export type DiscoveryFetch = (
  input: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal; redirect?: 'error' },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** Minimal logger so failures are reported without pulling in a logging framework. */
export interface DiscoveryLogger {
  warn(message: string, detail?: unknown): void;
}

/**
 * A provider-specific adapter that turns one profile's live endpoint into a
 * list of discovered catalog entries. Registered with a ModelDiscoveryService,
 * which handles caching, credential/failure fallback, and merging.
 */
export interface CatalogDiscoveryAdapter {
  /** Name for logging; also the cache partition key alongside the profile id. */
  readonly name: string;
  /** Whether this adapter knows how to discover models for `profile`. */
  handles(profile: ProviderProfile): boolean;
  /** Whether a fetch call needs a credential. When true and none is available, the adapter is never called. */
  readonly requiresCredential: boolean;
  /**
   * Extra value folded into the cache key, for state outside the profile and
   * credential that changes what the adapter would return (for example a
   * revision counter). A different value forces a refetch.
   */
  cacheScope?(profile: ProviderProfile): string | number;
  /**
   * Fetch the live catalog for `profile`. `credential` is the resolved
   * secret/environment value (see resolveCredential in provider-profile.ts),
   * undefined when requiresCredential is false. `fetchImpl` and `signal` are
   * how the service injects its fetch abstraction and timeout; an adapter
   * should pass `signal` through to whatever request(s) it issues.
   */
  fetch(input: {
    profile: ProviderProfile;
    credential: string | undefined;
    fetchImpl: DiscoveryFetch;
    signal: AbortSignal;
  }): Promise<DiscoveredCatalogEntry[]>;
}

/** Injectable clock, so cache TTL tests do not depend on wall-clock time. */
export type Clock = () => number;

interface CacheEntry {
  fetchedAt: number;
  entries: DiscoveredCatalogEntry[];
}

export interface ModelDiscoveryServiceOptions {
  /** TTL applied to every cache entry. Defaults to DISCOVERY_CACHE_TTL_MS. */
  ttlMs?: number;
  /** Per-fetch timeout. Defaults to DISCOVERY_FETCH_TIMEOUT_MS. */
  timeoutMs?: number;
  /** Fetch implementation to use. Defaults to global fetch. */
  fetchImpl?: DiscoveryFetch;
  /** Clock used for cache freshness. Defaults to Date.now. */
  clock?: Clock;
  /** Receives a message for every fallback-triggering failure. Optional. */
  logger?: DiscoveryLogger;
}

export class DiscoveryError extends Error {
  constructor(readonly code: CatalogDiscoveryError) { super(`Model discovery ${code}`); }
}

export interface DetailedCatalogResult {
  profile: ProviderProfile;
  source: CatalogDiscoverySource;
  error?: CatalogDiscoveryError;
}

type FetchResult = { entries: DiscoveredCatalogEntry[] } | { error: CatalogDiscoveryError };

export class ModelDiscoveryService {
  private readonly adapters: CatalogDiscoveryAdapter[] = [];
  private readonly cache = new Map<string, CacheEntry>();
  private readonly pendingFetches = new Map<string, Promise<FetchResult>>();
  private readonly ttlMs: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: DiscoveryFetch;
  private readonly clock: Clock;
  private readonly logger: DiscoveryLogger | undefined;

  constructor(options: ModelDiscoveryServiceOptions = {}) {
    this.ttlMs = options.ttlMs ?? DISCOVERY_CACHE_TTL_MS;
    this.timeoutMs = options.timeoutMs ?? DISCOVERY_FETCH_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? (globalThis.fetch as DiscoveryFetch);
    this.clock = options.clock ?? Date.now;
    this.logger = options.logger;
  }

  registerAdapter(adapter: CatalogDiscoveryAdapter): void { this.adapters.push(adapter); }

  async resolveCatalog(profile: ProviderProfile, credential: string | undefined): Promise<ProviderProfile> {
    return (await this.resolveCatalogDetailed(profile, credential)).profile;
  }

  async resolveCatalogDetailed(
    profile: ProviderProfile, credential: string | undefined, refresh = false,
  ): Promise<DetailedCatalogResult> {
    try {
      const adapter = this.adapters.find((candidate) => candidate.handles(profile));
      if (!adapter) return { profile, source: 'fallback', error: 'unsupported' };
      if (profile.noAuth) credential = undefined;
      if (adapter.requiresCredential && !profile.noAuth && !credential) {
        return { profile, source: 'fallback', error: 'auth' };
      }
      // Hash all request-affecting configuration and the complete credential. Never
      // persist keys or catalogs; configuration changes cannot reuse another endpoint.
      const cacheKey = createHash('sha256').update(JSON.stringify([adapter.name, profile, credential ?? null, adapter.cacheScope?.(profile) ?? null])).digest('hex');
      const cached = this.cache.get(cacheKey);
      if (!refresh && cached && this.clock() - cached.fetchedAt < this.ttlMs) {
        return { profile: mergeDiscoveredCatalog(profile, cached.entries), source: 'cached' };
      }
      let pending = this.pendingFetches.get(cacheKey);
      if (!pending) {
        pending = this.fetchWithFallback(adapter, profile, credential).then((result) => {
          if ('entries' in result) this.cache.set(cacheKey, { fetchedAt: this.clock(), entries: result.entries });
          return result;
        }).finally(() => { this.pendingFetches.delete(cacheKey); });
        this.pendingFetches.set(cacheKey, pending);
      }
      const result = await pending;
      if ('error' in result) {
        if (cached) cached.fetchedAt = Number.NEGATIVE_INFINITY;
        return { profile: cached ? mergeDiscoveredCatalog(profile, cached.entries) : profile,
          source: cached ? 'stale' : 'fallback', error: result.error };
      }
      return { profile: mergeDiscoveredCatalog(profile, result.entries), source: 'live' };
    } catch {
      this.warn('unavailable');
      return { profile, source: 'fallback', error: 'unavailable' };
    }
  }

  private warn(code: CatalogDiscoveryError): void {
    // Neither raw errors nor profile/endpoint text is safe to log.
    try { this.logger?.warn(`model discovery failed: ${code}`); } catch { /* logger is optional */ }
  }

  private async fetchWithFallback(
    adapter: CatalogDiscoveryAdapter, profile: ProviderProfile, credential: string | undefined,
  ): Promise<FetchResult> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const entries = await Promise.race([
        Promise.resolve().then(() => adapter.fetch({ profile, credential, fetchImpl: this.fetchImpl, signal: controller.signal })),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => { reject(new DiscoveryError('timeout')); controller.abort(); }, this.timeoutMs);
        }),
      ]);
      // Validate the merge before caching an adapter's result.
      mergeDiscoveredCatalog(profile, entries);
      return { entries };
    } catch (error) {
      const code = error instanceof DiscoveryError ? error.code : 'unavailable';
      this.warn(code);
      return { error: code };
    } finally { clearTimeout(timer); }
  }
}

/**
 * Context length, pricing and availability for a merged entry. Context length and pricing is decided
 * independently: the discovered entry's valid value wins, and the existing
 * profile entry's valid value fills in only when the discovered entry has none.
 * Malformed values on either side are ignored. Availability comes only from
 * the discovered entry.
 */
function discoveredMetadata(
  shipped: ModelCatalogEntry | undefined,
  entry: DiscoveredCatalogEntry,
): Pick<ModelCatalogEntry, 'contextLength' | 'pricing' | 'unavailable'> {
  const contextLength = isValidContextLength(entry.contextLength) ? entry.contextLength
    : isValidContextLength(shipped?.contextLength) ? shipped?.contextLength : undefined;
  const pricing = parseModelPricing(entry.pricing) ?? parseModelPricing(shipped?.pricing);
  return {
    ...(contextLength !== undefined ? { contextLength } : {}),
    ...(pricing !== undefined ? { pricing } : {}),
    // Live data decides availability; a saved marker never outlives it.
    ...(entry.unavailable !== undefined ? { unavailable: entry.unavailable } : {}),
  };
}

/**
 * Merge discovered entries over a profile's shipped catalog via
 * withCatalogOverrides(), applying the canonical-name policy for models the
 * shipped catalog does not already know:
 *
 * - An id already present in the shipped catalog keeps the shipped
 *   canonical name (and the shipped displayName when the discovered entry
 *   has none), so an already-fallback-capable model is never demoted to a
 *   profile-scoped canonical just because the live listing repeats it.
 * - A new id with an adapter-declared canonical uses that canonical, unless
 *   it collides with a canonical already used by a *different* id in the
 *   merged catalog — in which case it falls back to a profile-scoped
 *   canonical (see scopedCanonical) so the merged profile still passes
 *   validateProfile (which rejects duplicate canonicals).
 * - A new id with no adapter-declared canonical always gets a profile-scoped
 *   canonical.
 */
export function mergeDiscoveredCatalog(
  profile: ProviderProfile,
  discovered: readonly DiscoveredCatalogEntry[],
): ProviderProfile {
  const shippedById = new Map(profile.catalog.map((entry) => [entry.id, entry]));
  const usedCanonicals = new Set(profile.catalog.map((entry) => entry.canonical));

  const overrides: ModelCatalogEntry[] = [];
  const seen = new Set<string>();
  for (const entry of discovered) {
    if (!entry || typeof entry.id !== 'string' || !entry.id.trim() || seen.has(entry.id)) continue;
    seen.add(entry.id);
    const shipped = shippedById.get(entry.id);
    if (shipped !== undefined) {
      const displayName = shipped.displayName ?? entry.displayName;
      overrides.push({
        id: entry.id,
        canonical: shipped.canonical,
        ...(displayName !== undefined ? { displayName } : {}),
        ...discoveredMetadata(shipped, entry),
      });
      continue;
    }

    let canonical = entry.canonical;
    if (canonical === undefined || usedCanonicals.has(canonical)) {
      canonical = scopedCanonical(profile.id, entry.id);
    }
    const scoped = scopedCanonical(profile.id, entry.id);
    let suffix = 2;
    while (usedCanonicals.has(canonical)) canonical = `${scoped}:${suffix++}`;
    usedCanonicals.add(canonical);
    overrides.push({
      id: entry.id,
      canonical,
      ...(entry.displayName !== undefined ? { displayName: entry.displayName } : {}),
      ...discoveredMetadata(undefined, entry),
    });
  }

  return withCatalogOverrides(profile, overrides);
}
