// Live provider model-catalog discovery, overlaid on the shipped preset
// catalog in packages/protocol/src/provider-presets.ts.
//
// Model ids shipped in the static presets go stale as providers release and
// rename models faster than this repo ships releases. This module lets a
// ProviderProfile's catalog be refreshed from the provider's own live
// endpoint, while always falling back to the shipped catalog unchanged when
// discovery is unavailable, uncredentialed, slow, or failing. Nothing here
// throws to a caller: every failure is reported through an optional logger
// and the shipped profile is returned as-is.
//
// This module owns the fetch abstraction, the provider-adapter interface,
// the TTL cache, and the merge/canonical-assignment policy. It ships no real
// provider adapter: OpenRouter, Anthropic, Z.ai, OpenAI-compatible servers,
// and Ollama-native discovery are separate increments (TASK-90.1 through
// TASK-90.5) that each register a CatalogDiscoveryAdapter with a
// ModelDiscoveryService built here.

import { createHash } from 'node:crypto';

import { withCatalogOverrides, type ModelCatalogEntry, type ProviderProfile } from '@vsagent/protocol';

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
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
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

/**
 * Holds registered per-provider discovery adapters and a TTL cache of their
 * results, and exposes a single entry point that resolves a profile's
 * effective catalog: live-discovered entries merged over the shipped preset
 * catalog, or the shipped catalog unchanged on any failure.
 *
 * Only successful fetches are cached. A failed fetch (adapter error,
 * non-OK response, or timeout) is not cached at all, so the very next
 * lookup retries rather than being pinned to the shipped catalog for a
 * full TTL window after a transient outage. The cost is a retry on every
 * lookup while a provider stays down; that is preferable to a stale-empty
 * cache entry silently outliving a since-recovered endpoint, since lookups
 * are infrequent (session start / profile picker) rather than hot-path.
 *
 * The cache key incorporates the adapter name, profile id, and a credential
 * fingerprint (SHA-256 hash or 'none'). This ensures that a rotated credential
 * within a cache TTL window will refetch rather than serving the old result.
 *
 * Concurrent calls with the same cache key await a shared in-flight promise
 * rather than each issuing a fetch. When that shared fetch fails, every
 * waiting caller receives the shipped profile; the failure is not cached, so
 * the next lookup after it settles fetches again.
 *
 * Every failure (adapter.handles() throwing, fetch/merge error, or timeout)
 * is reported through the optional logger and the shipped profile is returned
 * unchanged. No error rejects the promise returned by resolveCatalog.
 */
export class ModelDiscoveryService {
  private readonly adapters: CatalogDiscoveryAdapter[] = [];
  private readonly cache = new Map<string, CacheEntry>();
  private readonly pendingFetches = new Map<string, Promise<DiscoveredCatalogEntry[] | undefined>>();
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

  registerAdapter(adapter: CatalogDiscoveryAdapter): void {
    this.adapters.push(adapter);
  }

  private credentialFingerprint(credential: string | undefined): string {
    if (credential === undefined) return 'none';
    return createHash('sha256').update(credential).digest('hex').slice(0, 8);
  }

  /**
   * The profile's effective catalog: shipped presets overlaid with whatever
   * a matching adapter discovers live, or the shipped profile unchanged if
   * no adapter matches, the credential is missing, the fetch fails or times
   * out, or the response is not OK. Never throws.
   */
  async resolveCatalog(
    profile: ProviderProfile,
    credential: string | undefined,
  ): Promise<ProviderProfile> {
    try {
      const adapter = this.adapters.find((candidate) => candidate.handles(profile));
      if (adapter === undefined) return profile;
      if (adapter.requiresCredential && (credential === undefined || credential === '')) {
        return profile;
      }

      const fingerprint = this.credentialFingerprint(credential);
      const cacheKey = `${adapter.name}:${profile.id}:${fingerprint}`;
      const cached = this.cache.get(cacheKey);
      const now = this.clock();
      let discovered: DiscoveredCatalogEntry[];
      if (cached !== undefined && now - cached.fetchedAt < this.ttlMs) {
        discovered = cached.entries;
      } else {
        let pending = this.pendingFetches.get(cacheKey);
        if (pending === undefined) {
          pending = this.fetchWithFallback(adapter, profile, credential).finally(() => {
            this.pendingFetches.delete(cacheKey);
          });
          this.pendingFetches.set(cacheKey, pending);
        }
        const fetched = await pending;
        if (fetched === undefined) return profile;
        this.cache.set(cacheKey, { fetchedAt: now, entries: fetched });
        discovered = fetched;
      }

      return mergeDiscoveredCatalog(profile, discovered);
    } catch (error) {
      this.logger?.warn(
        `model discovery failed for profile '${profile.id}'`,
        error,
      );
      return profile;
    }
  }

  private async fetchWithFallback(
    adapter: CatalogDiscoveryAdapter,
    profile: ProviderProfile,
    credential: string | undefined,
  ): Promise<DiscoveredCatalogEntry[] | undefined> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const entries = await adapter.fetch({
        profile,
        credential,
        fetchImpl: this.fetchImpl,
        signal: controller.signal,
      });
      return entries;
    } catch (error) {
      this.logger?.warn(
        `model discovery failed for profile '${profile.id}' via adapter '${adapter.name}'`,
        error,
      );
      return undefined;
    } finally {
      clearTimeout(timeout);
    }
  }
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
  for (const entry of discovered) {
    const shipped = shippedById.get(entry.id);
    if (shipped !== undefined) {
      const displayName = shipped.displayName ?? entry.displayName;
      overrides.push({
        id: entry.id,
        canonical: shipped.canonical,
        ...(displayName !== undefined ? { displayName } : {}),
      });
      continue;
    }

    let canonical = entry.canonical;
    if (canonical === undefined || usedCanonicals.has(canonical)) {
      canonical = scopedCanonical(profile.id, entry.id);
    }
    usedCanonicals.add(canonical);
    overrides.push({
      id: entry.id,
      canonical,
      ...(entry.displayName !== undefined ? { displayName: entry.displayName } : {}),
    });
  }

  return withCatalogOverrides(profile, overrides);
}
