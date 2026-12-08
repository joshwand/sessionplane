// Per-daemon Copilot inference state: the in-memory GitHub credential, the
// Copilot API client built on it, the configured token source, and the
// availability status derived from them. The token never appears in status,
// logs or RPC results.

import type { CopilotInferenceState, CopilotInferenceStatus, CopilotInferenceTokenSource } from '@sessionplane/protocol';

import { CopilotApiClient, CopilotApiError, describeCopilotFailure, type CopilotApiClientOptions } from './copilot-capi.js';
import { GhTokenError, GitHubCredentialHolder, readGhToken, type ExecFileFn } from './copilot-credential.js';

/** Daemon environment variable that turns Copilot inference on; any other value leaves it off. */
export const COPILOT_INFERENCE_ENV = 'SESSIONPLANE_COPILOT_INFERENCE';
export const COPILOT_INFERENCE_ENABLED_VALUE = '1';
/** How long a failed availability probe is reused before asking the Copilot API again. */
export const AVAILABILITY_FAILURE_TTL_MS = 30_000;

export const COPILOT_DISABLED_MESSAGE =
  `Copilot inference is off; start the daemon with ${COPILOT_INFERENCE_ENV}=${COPILOT_INFERENCE_ENABLED_VALUE} to enable it`;
/** Longest token or login accepted by setCredential. */
export const COPILOT_CREDENTIAL_MAX_LENGTH = 4096;
const CREDENTIAL_FORBIDDEN_CHARS = /[\s\u0000-\u001f\u007f]/;
const CHECKING_MESSAGE = 'Checking Copilot availability';
const SIGNED_OUT_MESSAGE = 'No GitHub token; sign in to GitHub from the extension or run gh auth login';
const SIGNED_OUT_REJECTED_MESSAGE = 'GitHub rejected the token; sign in again';
const NO_COPILOT_MESSAGE = 'This GitHub account has no Copilot plan';
const UNAVAILABLE_MESSAGE = 'The Copilot API could not be reached';

export function copilotInferenceEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[COPILOT_INFERENCE_ENV] === COPILOT_INFERENCE_ENABLED_VALUE;
}

export function disabledCopilotInferenceStatus(): CopilotInferenceStatus {
  return { state: 'disabled', message: COPILOT_DISABLED_MESSAGE };
}

/** Trims a token or login and returns it, or undefined when it is empty, too long or has whitespace or control characters. */
export function normalizeCredentialText(value: string): string | undefined {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > COPILOT_CREDENTIAL_MAX_LENGTH) return undefined;
  return CREDENTIAL_FORBIDDEN_CHARS.test(trimmed) ? undefined : trimmed;
}

/** gh failures that mean there is no usable gh login; other failures are transient and keep the current token. */
const GH_CLEARING_CODES: readonly string[] = ['gh-missing', 'gh-not-logged-in'];

export interface CopilotInferenceServiceOptions {
  userAgent: string;
  /** Called when a client should push a fresh token (source `vscode`). */
  onCredentialNeeded: () => void;
  /** Called when the status may have changed, so the daemon can broadcast it. */
  onStatusChanged?: () => void;
  /** Injected gh runner. */
  exec?: ExecFileFn;
  log?: (message: string) => void;
  now?: () => number;
  clientOptions?: Partial<Omit<CopilotApiClientOptions, 'holder' | 'userAgent' | 'log'>>;
}

interface ProbeResult {
  token: string;
  kind: CopilotApiError['kind'] | undefined;
  at: number;
}

export class CopilotInferenceService {
  readonly holder = new GitHubCredentialHolder();
  readonly client: CopilotApiClient;
  private source: CopilotInferenceTokenSource | undefined;
  private probeResult: ProbeResult | undefined;
  private probeInflight: string | undefined;
  /** Last failure line written to the log, so an identical repeat inside the failure cache window is skipped. */
  private lastProbeLog: { line: string; at: number } | undefined;
  /** Bumped by every setCredential; an asynchronous gh read from an older generation is dropped. */
  private generation = 0;
  private mutating = false;
  private readonly exec: ExecFileFn | undefined;
  private readonly log: (message: string) => void;
  private readonly now: () => number;
  private readonly unsubscribe: () => void;

  constructor(private readonly options: CopilotInferenceServiceOptions) {
    this.exec = options.exec;
    this.log = options.log ?? (() => undefined);
    this.now = options.now ?? Date.now;
    this.client = new CopilotApiClient({
      ...options.clientOptions,
      holder: this.holder,
      userAgent: options.userAgent,
      log: (message) => this.log(message),
    });
    this.unsubscribe = this.holder.onChange(() => {
      this.probeResult = undefined;
      if (!this.mutating) this.options.onStatusChanged?.();
    });
  }

  getSource(): CopilotInferenceTokenSource | undefined {
    return this.source;
  }

  /**
   * Applies a setCredential request and broadcasts the status change once.
   * For `gh` the daemon reads the token itself; a read that finishes after a
   * newer setCredential is dropped. Only a missing or logged-out gh clears the
   * holder; a transient gh failure keeps the current token and is thrown.
   */
  async setCredential(params: {
    source: CopilotInferenceTokenSource;
    token?: string;
    login?: string;
    clear?: boolean;
  }): Promise<CopilotInferenceStatus> {
    const generation = ++this.generation;
    this.source = params.source;
    this.holder.setFreshTokenRequester(
      params.clear === true ? undefined : params.source === 'gh' ? () => this.requestGhToken() : () => this.options.onCredentialNeeded(),
    );
    if (params.clear === true) {
      this.mutate(() => this.holder.clear());
    } else if (params.source === 'vscode') {
      this.mutate(() => this.holder.set(params.token as string, params.login));
    } else {
      let token: string;
      try {
        token = await readGhToken(this.exec);
      } catch (err) {
        if (generation !== this.generation) return this.status();
        if (err instanceof GhTokenError && GH_CLEARING_CODES.includes(err.code)) {
          this.mutate(() => this.holder.clear());
          this.options.onStatusChanged?.();
        }
        throw err;
      }
      if (generation !== this.generation) return this.status();
      this.mutate(() => this.holder.set(token, params.login));
    }
    this.options.onStatusChanged?.();
    return this.status();
  }

  /** Runs a holder change without the per-change broadcast, so the caller broadcasts once. */
  private mutate(change: () => void): void {
    this.mutating = true;
    try {
      change();
    } finally {
      this.mutating = false;
    }
  }

  /** Re-runs gh; the holder's waiters see the token through set(). A result from an older generation is dropped. */
  private requestGhToken(): void {
    const generation = this.generation;
    readGhToken(this.exec).then(
      (token) => {
        if (generation === this.generation) this.holder.set(token, this.holder.getLogin());
      },
      (err: unknown) => this.log(`gh token refresh failed: ${err instanceof Error ? err.name : 'error'}`),
    );
  }

  /**
   * Last known availability, returned immediately. With a token and no usable
   * probe result it reports `checking` and probes in the background; the status
   * change is broadcast when the probe finishes.
   */
  status(): CopilotInferenceStatus {
    const base: CopilotInferenceStatus = { state: 'available' };
    if (this.source !== undefined) base.source = this.source;
    const login = this.holder.getLogin();
    if (login !== undefined) base.login = login;
    const token = this.holder.get();
    if (token === undefined) return { ...base, state: 'signed-out', message: SIGNED_OUT_MESSAGE };
    const result = this.probeResult?.token === token ? this.probeResult : undefined;
    const stale = result !== undefined && result.kind !== undefined && this.now() - result.at >= AVAILABILITY_FAILURE_TTL_MS;
    if (result === undefined || stale) void this.probe(token);
    if (result === undefined) return { ...base, state: 'checking', message: CHECKING_MESSAGE };
    return result.kind === undefined ? base : { ...base, ...describeFailure(result.kind) };
  }

  private async probe(token: string): Promise<void> {
    if (this.probeInflight === token) return;
    this.probeInflight = token;
    const previous = this.probeResult?.token === token ? this.probeResult.kind : 'pending';
    let kind: CopilotApiError['kind'] | undefined;
    try {
      await this.client.getBaseUrl();
    } catch (err) {
      kind = err instanceof CopilotApiError ? err.kind : 'unavailable';
      this.logProbeFailure(err);
    }
    if (this.probeInflight === token) this.probeInflight = undefined;
    if (this.holder.get() !== token) return;
    this.probeResult = { token, kind, at: this.now() };
    if (previous !== kind) this.options.onStatusChanged?.();
  }

  private logProbeFailure(err: unknown): void {
    const line = `copilot availability probe failed: ${describeCopilotFailure(err)}`;
    const now = this.now();
    const last = this.lastProbeLog;
    if (last !== undefined && last.line === line && now - last.at < AVAILABILITY_FAILURE_TTL_MS) return;
    this.lastProbeLog = { line, at: now };
    this.log(line);
  }

  dispose(): void {
    this.unsubscribe();
    this.holder.setFreshTokenRequester(undefined);
    this.client.dispose();
  }
}

function describeFailure(kind: CopilotApiError['kind']): { state: CopilotInferenceState; message: string } {
  switch (kind) {
    case 'signed-out':
      return { state: 'signed-out', message: SIGNED_OUT_REJECTED_MESSAGE };
    case 'no-copilot':
      return { state: 'no-copilot', message: NO_COPILOT_MESSAGE };
    case 'unavailable':
      return { state: 'unavailable', message: UNAVAILABLE_MESSAGE };
  }
}
