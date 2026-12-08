// Copilot API (CAPI) discovery and model catalog, plus the CopilotUpstream
// the loopback proxy uses. The GitHub token comes from GitHubCredentialHolder;
// caches are keyed by a SHA-256 of the token and held in memory only.

import { createHash } from 'node:crypto';

import { NANO_AIU_PER_CREDIT, parseModelCreditPricing, type ModelCreditPricing, type ModelUnavailable } from '@sessionplane/protocol';

import { GITHUB_API_VERSION, GITHUB_API_VERSION_HEADER, type CopilotUpstream } from './copilot-proxy.js';
import type { GitHubCredentialHolder } from './copilot-credential.js';

export const GITHUB_API_URL = 'https://api.github.com';
export const COPILOT_USER_PATH = '/copilot_internal/user';
export const COPILOT_MODELS_PATH = '/models';
export const MESSAGES_ENDPOINT = '/v1/messages';
export const CLAUDE_MODEL_ID_PATTERN = /claude/i;
export const POLICY_STATE_ENABLED = 'enabled';
export const UNAVAILABLE_CODE_POLICY_DISABLED = 'policy-disabled';
export const UNAVAILABLE_MESSAGE_POLICY_DISABLED = 'Disabled by your Copilot plan or policy';
export const UNAVAILABLE_MESSAGE_REFUSED = 'Not available to SessionPlane with this Copilot account';
export const TOKENS_PER_MILLION = 1e6;
export const DISCOVERY_TTL_MS = 30 * 60 * 1000;
export const DISCOVERY_REFRESH_LEAD_MS = 5 * 60 * 1000;
export const CAPI_REQUEST_TIMEOUT_MS = 15_000;
export const CAPI_REJECTION_STATUSES: readonly number[] = [401, 403, 404];
export const DEFAULT_BASE_PROTOCOLS: readonly string[] = ['https:'];

export type CopilotAvailabilityError = 'signed-out' | 'no-copilot' | 'unavailable';

export class CopilotApiError extends Error {
  constructor(
    readonly kind: CopilotAvailabilityError,
    message: string,
    readonly status?: number,
    cause?: unknown,
  ) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'CopilotApiError';
  }
}

/** Longest error message or cause text written to a log line. */
const LOG_DETAIL_MAX_CHARS = 300;
const BEARER_PATTERN = /Bearer\s+\S+/gi;
const MAX_CAUSE_DEPTH = 5;

function clip(text: string): string {
  return text.replace(BEARER_PATTERN, 'Bearer [redacted]').slice(0, LOG_DETAIL_MAX_CHARS);
}

/** The error code and message of the innermost cause in an error's `cause` chain, when there is one. */
function rootCause(err: unknown): string | undefined {
  let current: unknown = err instanceof Error ? err.cause : undefined;
  let found: unknown;
  for (let depth = 0; current !== undefined && current !== null && depth < MAX_CAUSE_DEPTH; depth++) {
    found = current;
    current = current instanceof Error ? current.cause : undefined;
  }
  if (found === undefined) return undefined;
  if (!(found instanceof Error)) return clip(String(found));
  const code = (found as { code?: unknown }).code;
  return clip(typeof code === 'string' ? `${code}: ${found.message}` : `${found.name}: ${found.message}`);
}

/**
 * One-line description of a Copilot failure for daemon.log: kind, HTTP status,
 * message and underlying cause. It never includes the token or request headers.
 */
export function describeCopilotFailure(err: unknown): string {
  const kind = err instanceof CopilotApiError ? err.kind : 'unavailable';
  const parts = [`kind=${kind}`];
  if (err instanceof CopilotApiError && err.status !== undefined) parts.push(`status=${err.status}`);
  parts.push(`message=${clip(err instanceof Error ? `${err.name}: ${err.message}` : String(err))}`);
  const cause = rootCause(err);
  if (cause !== undefined) parts.push(`cause=${cause}`);
  return parts.join(' ');
}

export interface CapiModel {
  id: string;
  displayName: string;
  /** Raw `policy.state` from the catalog, when present. */
  policyState: string | undefined;
  /** True when the policy state is `enabled` or absent. */
  enabled: boolean;
  /** Credits per million tokens, from the catalog's `billing.token_prices`. */
  creditPricing?: ModelCreditPricing;
  /** Set when the policy disables the model or upstream has refused it. */
  unavailable?: ModelUnavailable;
}

/** A model upstream refused, whether or not the catalog lists it. */
export interface RefusedModel {
  id: string;
  unavailable: ModelUnavailable;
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
  /** URL protocols accepted for endpoints.api; https only unless a test overrides it. */
  allowedBaseProtocols?: readonly string[];
  log?: (message: string, fields?: Record<string, unknown>) => void;
}

interface CacheEntry {
  tokenHash: string;
  baseUrl: string;
  expiresAt: number;
  catalog?: CapiModel[];
  /** Models upstream refused for this token, by id, with the refusal code. */
  refused: Map<string, string>;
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
  private readonly allowedBaseProtocols: readonly string[];
  private readonly unsubscribe: () => void;
  private readonly log: (message: string, fields?: Record<string, unknown>) => void;
  private entry: CacheEntry | undefined;
  private revision = 0;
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
    this.allowedBaseProtocols = options.allowedBaseProtocols ?? DEFAULT_BASE_PROTOCOLS;
    this.log = options.log ?? (() => undefined);
    this.unsubscribe = this.holder.onChange(() => this.invalidate());
  }

  /** Drops the cached discovery and catalog and cancels the background refresh. */
  invalidate(): void {
    if (this.entry?.refreshTimer) clearTimeout(this.entry.refreshTimer);
    if (this.entry !== undefined) this.revision += 1;
    this.entry = undefined;
    this.inflight = undefined;
  }

  /** Changes whenever the catalog is refetched, a model is newly refused, or the cache entry is dropped. */
  catalogRevision(): number {
    return this.revision;
  }

  /** Records that upstream refused the model for the cached token; a repeat of the same code changes nothing. */
  markRefused(modelId: string, code: string): void {
    const entry = this.entry;
    if (entry === undefined) return;
    if (entry.refused.get(modelId) === code) return;
    entry.refused.set(modelId, code);
    this.revision += 1;
  }

  /** Models refused for the cached token, including ones the catalog does not list. */
  refusedModels(): RefusedModel[] {
    return [...(this.entry?.refused ?? [])].map(([id, code]) => ({ id, unavailable: refusalOf(code) }));
  }

  /** Unsubscribes from the holder and cancels the background refresh. */
  dispose(): void {
    this.unsubscribe();
    this.invalidate();
  }

  /** Drops the entry and in-flight request that belong to the given token only. */
  private invalidateFor(tokenHash: string): void {
    if (this.entry?.tokenHash === tokenHash) {
      if (this.entry.refreshTimer) clearTimeout(this.entry.refreshTimer);
      this.revision += 1;
      this.entry = undefined;
    }
    if (this.inflight?.tokenHash === tokenHash) this.inflight = undefined;
  }

  async getBaseUrl(): Promise<string> {
    return (await this.ensureEntry()).baseUrl;
  }

  /**
   * Claude models that support the Messages endpoint, with their policy state,
   * credit pricing, and any refusal recorded since the entry was created.
   */
  async getCatalog(): Promise<CapiModel[]> {
    const entry = await this.ensureEntry();
    const catalog = await this.loadCatalog(entry);
    return catalog.map((model) => applyRefusal(model, entry.refused.get(model.id)));
  }

  private async loadCatalog(entry: CacheEntry): Promise<CapiModel[]> {
    if (entry.catalog) return entry.catalog;
    if (!entry.catalogInflight) {
      const token = this.requireToken();
      const promise = this.fetchCatalog(entry.baseUrl, token).then(
        (catalog) => {
          if (this.entry === entry) {
            entry.catalog = catalog;
            this.revision += 1;
          }
          return catalog;
        },
        (err: unknown) => {
          this.log(`copilot model catalog fetch failed: ${describeCopilotFailure(err)}`);
          if (err instanceof CopilotApiError && CAPI_REJECTION_STATUSES.includes(err.status ?? 0)) {
            this.invalidateFor(entry.tokenHash);
          }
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
      onForbidden: (rejected) => this.invalidateFor(hashToken(rejected)),
    };
  }

  private async handleUnauthorized(rejected: string): Promise<string | undefined> {
    const current = this.holder.get();
    if (current !== undefined && current !== rejected) return current;
    this.invalidateFor(hashToken(rejected));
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

  private async discover(token: string, tokenHash: string, retried = false): Promise<CacheEntry> {
    const res = await this.get(this.githubApiUrl + COPILOT_USER_PATH, this.headers(token));
    if (res.status === 401) {
      this.invalidateFor(tokenHash);
      throw new CopilotApiError('signed-out', 'GitHub rejected the Copilot token', 401);
    }
    if (res.status === 403 || res.status === 404) {
      this.invalidateFor(tokenHash);
      throw new CopilotApiError('no-copilot', 'This GitHub account has no Copilot access', res.status);
    }
    if (!res.ok) throw new CopilotApiError('unavailable', `Copilot discovery failed with HTTP ${res.status}`, res.status);
    const body = (await res.json().catch(() => undefined)) as { endpoints?: { api?: unknown } } | undefined;
    const api = body?.endpoints?.api;
    if (typeof api !== 'string' || api.length === 0) {
      throw new CopilotApiError('unavailable', 'Copilot discovery response has no endpoints.api');
    }
    let parsed: URL | undefined;
    try {
      parsed = new URL(api);
    } catch {
      parsed = undefined;
    }
    if (parsed === undefined || !this.allowedBaseProtocols.includes(parsed.protocol)) {
      this.log('copilot discovery returned an unusable endpoints.api', { protocol: parsed?.protocol });
      throw new CopilotApiError('unavailable', 'Copilot discovery returned an unusable endpoints.api');
    }
    const current = this.holder.get();
    if (current !== token) {
      if (current === undefined) throw new CopilotApiError('signed-out', 'No GitHub token is set for Copilot');
      if (retried) throw new CopilotApiError('unavailable', 'GitHub token changed during discovery');
      return this.discover(current, hashToken(current), true);
    }
    const refused = this.entry?.tokenHash === tokenHash ? this.entry.refused : new Map<string, string>();
    const entry: CacheEntry = { tokenHash, baseUrl: api.replace(/\/+$/, ''), expiresAt: this.now() + this.ttlMs, refused };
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
          this.log(`copilot background discovery refresh failed: ${describeCopilotFailure(err)}`);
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
    if (res.status === 403 || res.status === 404) {
      throw new CopilotApiError('no-copilot', 'Copilot refused the model list request', res.status);
    }
    if (!res.ok) throw new CopilotApiError('unavailable', `Copilot model list failed with HTTP ${res.status}`, res.status);
    const body = (await res.json().catch(() => undefined)) as { data?: unknown } | undefined;
    if (!Array.isArray(body?.data)) throw new CopilotApiError('unavailable', 'Copilot model list has no data array');
    return parseCatalog(body.data);
  }

  private async get(url: string, headers: Record<string, string>): Promise<Response> {
    try {
      return await this.fetchFn(url, { method: 'GET', headers, signal: AbortSignal.timeout(this.requestTimeoutMs) });
    } catch (err) {
      const detail = err instanceof Error ? `${err.name}: ${err.message}` : 'error';
      throw new CopilotApiError('unavailable', `Copilot request failed: ${clip(detail)}`, undefined, err);
    }
  }
}

interface RawModel {
  id?: unknown;
  name?: unknown;
  supported_endpoints?: unknown;
  policy?: { state?: unknown };
  billing?: { token_prices?: unknown };
}

function refusalOf(code: string): ModelUnavailable {
  return { code, message: UNAVAILABLE_MESSAGE_REFUSED };
}

function applyRefusal(model: CapiModel, code: string | undefined): CapiModel {
  if (code === undefined) return model;
  return { ...model, enabled: false, unavailable: refusalOf(code) };
}

const isNonNegativeNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** Credits per million tokens from `billing.token_prices`, or undefined when it is missing or malformed. */
export function parseTokenPrices(value: unknown): ModelCreditPricing | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const { batch_size: batchSize, input_price: input, output_price: output, cache_price: cache } = value as Record<string, unknown>;
  if (typeof batchSize !== 'number' || !Number.isFinite(batchSize) || batchSize <= 0) return undefined;
  if (!isNonNegativeNumber(input) || !isNonNegativeNumber(output)) return undefined;
  const perMillion = (price: number): number => ((price / NANO_AIU_PER_CREDIT) * TOKENS_PER_MILLION) / batchSize;
  return parseModelCreditPricing({
    inputPerMillionTokens: perMillion(input),
    outputPerMillionTokens: perMillion(output),
    ...(isNonNegativeNumber(cache) ? { cacheReadPerMillionTokens: perMillion(cache) } : {}),
  });
}

/** Keeps Claude models whose supported_endpoints include the Messages endpoint. */
export function parseCatalog(data: readonly unknown[]): CapiModel[] {
  const out: CapiModel[] = [];
  for (const item of data) {
    const m = item as RawModel;
    if (typeof m.id !== 'string' || !CLAUDE_MODEL_ID_PATTERN.test(m.id)) continue;
    if (!Array.isArray(m.supported_endpoints) || !m.supported_endpoints.includes(MESSAGES_ENDPOINT)) continue;
    const policyState = typeof m.policy?.state === 'string' ? m.policy.state : undefined;
    const enabled = policyState === undefined || policyState === POLICY_STATE_ENABLED;
    const creditPricing = parseTokenPrices(m.billing?.token_prices);
    out.push({
      id: m.id,
      displayName: typeof m.name === 'string' ? m.name : m.id,
      policyState,
      enabled,
      ...(creditPricing !== undefined ? { creditPricing } : {}),
      ...(enabled ? {} : { unavailable: { code: UNAVAILABLE_CODE_POLICY_DISABLED, message: UNAVAILABLE_MESSAGE_POLICY_DISABLED } }),
    });
  }
  return out;
}
