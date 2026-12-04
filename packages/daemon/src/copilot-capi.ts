// Copilot API (CAPI) discovery and model catalog, plus the CopilotUpstream
// the loopback proxy uses. The GitHub token comes from GitHubCredentialHolder;
// caches are keyed by a SHA-256 of the token and held in memory only.

import { createHash } from 'node:crypto';

import { GITHUB_API_VERSION, GITHUB_API_VERSION_HEADER, type CopilotUpstream } from './copilot-proxy.js';
import type { GitHubCredentialHolder } from './copilot-credential.js';

export const GITHUB_API_URL = 'https://api.github.com';
export const COPILOT_USER_PATH = '/copilot_internal/user';
export const COPILOT_MODELS_PATH = '/models';
export const MESSAGES_ENDPOINT = '/v1/messages';
export const CLAUDE_MODEL_ID_PATTERN = /claude/i;
export const POLICY_STATE_ENABLED = 'enabled';
export const DISCOVERY_TTL_MS = 30 * 60 * 1000;
export const DISCOVERY_REFRESH_LEAD_MS = 5 * 60 * 1000;
export const CAPI_REQUEST_TIMEOUT_MS = 15_000;

export type CopilotAvailabilityError = 'signed-out' | 'no-copilot' | 'unavailable';

export class CopilotApiError extends Error {
  constructor(
    readonly kind: CopilotAvailabilityError,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'CopilotApiError';
  }
}

export interface CapiModel {
  id: string;
  displayName: string;
  /** Raw `policy.state` from the catalog, when present. */
  policyState: string | undefined;
  /** True when the policy state is `enabled` or absent. */
  enabled: boolean;
}

export interface CopilotApiClientOptions {
  holder: GitHubCredentialHolder;
  /** SessionPlane user agent; no first-party editor or integration identity is sent. */
  userAgent: string;
  githubApiUrl?: string;
  fetchFn?: typeof fetch;
  now?: () => number;
  ttlMs?: number;
  refreshLeadMs?: number;
  requestTimeoutMs?: number;
  log?: (message: string, fields?: Record<string, unknown>) => void;
}

interface CacheEntry {
  tokenHash: string;
  baseUrl: string;
  expiresAt: number;
  catalog?: CapiModel[];
  catalogInflight?: Promise<CapiModel[]> | undefined;
  refreshTimer?: ReturnType<typeof setTimeout> | undefined;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function createCopilotApiClient(options: CopilotApiClientOptions): CopilotApiClient {
  return new CopilotApiClient(options);
}

export class CopilotApiClient {
  private readonly holder: GitHubCredentialHolder;
  private readonly userAgent: string;
  private readonly githubApiUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly refreshLeadMs: number;
  private readonly requestTimeoutMs: number;
  private readonly log: (message: string, fields?: Record<string, unknown>) => void;
  private entry: CacheEntry | undefined;
  private inflight: { tokenHash: string; promise: Promise<CacheEntry> } | undefined;

  constructor(options: CopilotApiClientOptions) {
    this.holder = options.holder;
    this.userAgent = options.userAgent;
    this.githubApiUrl = (options.githubApiUrl ?? GITHUB_API_URL).replace(/\/+$/, '');
    this.fetchFn = options.fetchFn ?? fetch;
    this.now = options.now ?? Date.now;
    this.ttlMs = options.ttlMs ?? DISCOVERY_TTL_MS;
    this.refreshLeadMs = options.refreshLeadMs ?? DISCOVERY_REFRESH_LEAD_MS;
    this.requestTimeoutMs = options.requestTimeoutMs ?? CAPI_REQUEST_TIMEOUT_MS;
    this.log = options.log ?? (() => undefined);
    this.holder.onChange(() => this.invalidate());
  }

  /** Drops the cached discovery and catalog and cancels the background refresh. */
  invalidate(): void {
    if (this.entry?.refreshTimer) clearTimeout(this.entry.refreshTimer);
    this.entry = undefined;
    this.inflight = undefined;
  }

  async getBaseUrl(): Promise<string> {
    return (await this.ensureEntry()).baseUrl;
  }

  /** Claude models that support the Messages endpoint, with their policy state. */
  async getCatalog(): Promise<CapiModel[]> {
    const entry = await this.ensureEntry();
    if (entry.catalog) return entry.catalog;
    if (!entry.catalogInflight) {
      const token = this.requireToken();
      const promise = this.fetchCatalog(entry.baseUrl, token).then(
        (catalog) => {
          if (this.entry === entry) entry.catalog = catalog;
          return catalog;
        },
        (err: unknown) => {
          if (err instanceof CopilotApiError && (err.status === 401 || err.status === 403)) this.invalidate();
          throw err;
        },
      );
      entry.catalogInflight = promise;
      const clear = (): void => {
        entry.catalogInflight = undefined;
      };
      promise.then(clear, clear);
    }
    return entry.catalogInflight;
  }

  /** The upstream for createCopilotProxy, including the 401 refresh path. */
  upstream(): CopilotUpstream {
    return {
      getBaseUrl: () => this.getBaseUrl(),
      getToken: () => this.requireToken(),
      onUnauthorized: (rejected) => this.handleUnauthorized(rejected),
      onForbidden: () => this.invalidate(),
    };
  }

  private async handleUnauthorized(rejected: string): Promise<string | undefined> {
    this.invalidate();
    const current = this.holder.get();
    if (current !== undefined && current !== rejected) return current;
    try {
      const fresh = await this.holder.requestFresh();
      return fresh !== rejected ? fresh : undefined;
    } catch (err) {
      this.log('copilot fresh token request failed', { error: err instanceof Error ? err.message : String(err) });
      return undefined;
    }
  }

  private requireToken(): string {
    const token = this.holder.get();
    if (token === undefined) throw new CopilotApiError('signed-out', 'No GitHub token is set for Copilot');
    return token;
  }

  private async ensureEntry(): Promise<CacheEntry> {
    const token = this.requireToken();
    const tokenHash = hashToken(token);
    if (this.entry && this.entry.tokenHash !== tokenHash) this.invalidate();
    if (this.entry && this.entry.expiresAt > this.now()) return this.entry;
    if (this.inflight && this.inflight.tokenHash === tokenHash) return this.inflight.promise;
    const promise = this.discover(token, tokenHash);
    const record = { tokenHash, promise };
    this.inflight = record;
    const clear = (): void => {
      if (this.inflight === record) this.inflight = undefined;
    };
    promise.then(clear, clear);
    return promise;
  }

  private headers(token: string): Record<string, string> {
    return {
      Authorization: `Bearer ${token}`,
      'User-Agent': this.userAgent,
      Accept: 'application/json',
    };
  }

  private async discover(token: string, tokenHash: string): Promise<CacheEntry> {
    const res = await this.get(this.githubApiUrl + COPILOT_USER_PATH, this.headers(token));
    if (res.status === 401) {
      this.invalidate();
      throw new CopilotApiError('signed-out', 'GitHub rejected the Copilot token', 401);
    }
    if (res.status === 403 || res.status === 404) {
      this.invalidate();
      throw new CopilotApiError('no-copilot', 'This GitHub account has no Copilot access', res.status);
    }
    if (!res.ok) throw new CopilotApiError('unavailable', `Copilot discovery failed with HTTP ${res.status}`, res.status);
    const body = (await res.json().catch(() => undefined)) as { endpoints?: { api?: unknown } } | undefined;
    const api = body?.endpoints?.api;
    if (typeof api !== 'string' || api.length === 0) {
      throw new CopilotApiError('unavailable', 'Copilot discovery response has no endpoints.api');
    }
    if (this.holder.get() !== token) throw new CopilotApiError('unavailable', 'GitHub token changed during discovery');
    const entry: CacheEntry = { tokenHash, baseUrl: api.replace(/\/+$/, ''), expiresAt: this.now() + this.ttlMs };
    this.entry = entry;
    this.scheduleRefresh(entry);
    return entry;
  }

  private scheduleRefresh(entry: CacheEntry): void {
    const delay = Math.max(0, this.ttlMs - this.refreshLeadMs);
    entry.refreshTimer = setTimeout(() => {
      if (this.entry !== entry) return;
      const token = this.holder.get();
      if (token === undefined || hashToken(token) !== entry.tokenHash) return;
      const hadCatalog = entry.catalog !== undefined;
      this.discover(token, entry.tokenHash)
        .then((next) => {
          if (hadCatalog) void this.getCatalog().catch(() => undefined);
          return next;
        })
        .catch((err: unknown) => {
          this.log('copilot background discovery refresh failed', {
            error: err instanceof Error ? err.message : String(err),
          });
        });
    }, delay);
    entry.refreshTimer.unref?.();
  }

  private async fetchCatalog(baseUrl: string, token: string): Promise<CapiModel[]> {
    const res = await this.get(baseUrl + COPILOT_MODELS_PATH, {
      ...this.headers(token),
      [GITHUB_API_VERSION_HEADER]: GITHUB_API_VERSION,
    });
    if (res.status === 401) throw new CopilotApiError('signed-out', 'GitHub rejected the Copilot token', 401);
    if (res.status === 403) throw new CopilotApiError('no-copilot', 'Copilot refused the model list request', 403);
    if (!res.ok) throw new CopilotApiError('unavailable', `Copilot model list failed with HTTP ${res.status}`, res.status);
    const body = (await res.json().catch(() => undefined)) as { data?: unknown } | undefined;
    if (!Array.isArray(body?.data)) throw new CopilotApiError('unavailable', 'Copilot model list has no data array');
    return parseCatalog(body.data);
  }

  private async get(url: string, headers: Record<string, string>): Promise<Response> {
    try {
      return await this.fetchFn(url, { method: 'GET', headers, signal: AbortSignal.timeout(this.requestTimeoutMs) });
    } catch (err) {
      throw new CopilotApiError('unavailable', `Copilot request failed: ${err instanceof Error ? err.name : 'error'}`);
    }
  }
}

interface RawModel {
  id?: unknown;
  name?: unknown;
  supported_endpoints?: unknown;
  policy?: { state?: unknown };
}

/** Keeps Claude models whose supported_endpoints include the Messages endpoint. */
export function parseCatalog(data: readonly unknown[]): CapiModel[] {
  const out: CapiModel[] = [];
  for (const item of data) {
    const m = item as RawModel;
    if (typeof m.id !== 'string' || !CLAUDE_MODEL_ID_PATTERN.test(m.id)) continue;
    if (!Array.isArray(m.supported_endpoints) || !m.supported_endpoints.includes(MESSAGES_ENDPOINT)) continue;
    const policyState = typeof m.policy?.state === 'string' ? m.policy.state : undefined;
    out.push({
      id: m.id,
      displayName: typeof m.name === 'string' ? m.name : m.id,
      policyState,
      enabled: policyState === undefined || policyState === POLICY_STATE_ENABLED,
    });
  }
  return out;
}
