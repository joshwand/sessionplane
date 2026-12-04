// Per-daemon Copilot inference state: the in-memory GitHub credential, the
// Copilot API client built on it, the configured token source, and the
// availability status derived from them. The token never appears in status,
// logs or RPC results.

import type { CopilotInferenceState, CopilotInferenceStatus, CopilotInferenceTokenSource } from '@sessionplane/protocol';

import { CopilotApiClient, CopilotApiError, type CopilotApiClientOptions } from './copilot-capi.js';
import { GitHubCredentialHolder, readGhToken, type ExecFileFn } from './copilot-credential.js';

/** Daemon environment variable that turns Copilot inference on; any other value leaves it off. */
export const COPILOT_INFERENCE_ENV = 'SESSIONPLANE_COPILOT_INFERENCE';
export const COPILOT_INFERENCE_ENABLED_VALUE = '1';
/** How long a failed availability probe is reused before asking the Copilot API again. */
export const AVAILABILITY_FAILURE_TTL_MS = 30_000;

export const COPILOT_DISABLED_MESSAGE =
  `Copilot inference is off; start the daemon with ${COPILOT_INFERENCE_ENV}=${COPILOT_INFERENCE_ENABLED_VALUE} to enable it`;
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

export class CopilotInferenceService {
  readonly holder = new GitHubCredentialHolder();
  readonly client: CopilotApiClient;
  private source: CopilotInferenceTokenSource | undefined;
  private lastFailure: { kind: CopilotApiError['kind']; status: number | undefined; at: number } | undefined;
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
      this.lastFailure = undefined;
      this.options.onStatusChanged?.();
    });
  }

  getSource(): CopilotInferenceTokenSource | undefined {
    return this.source;
  }

  /**
   * Applies a setCredential request. For `gh` the daemon reads the token
   * itself and a failure is thrown to the caller after the holder is cleared.
   */
  async setCredential(params: {
    source: CopilotInferenceTokenSource;
    token?: string;
    login?: string;
    clear?: boolean;
  }): Promise<CopilotInferenceStatus> {
    this.source = params.source;
    this.holder.setFreshTokenRequester(params.source === 'gh' ? () => this.requestGhToken() : () => this.options.onCredentialNeeded());
    if (params.clear === true) {
      this.holder.clear();
    } else if (params.source === 'vscode') {
      this.holder.set(params.token as string, params.login);
    } else {
      try {
        this.holder.set(await readGhToken(this.exec), params.login);
      } catch (err) {
        this.holder.clear();
        this.options.onStatusChanged?.();
        throw err;
      }
    }
    this.options.onStatusChanged?.();
    return this.status();
  }

  /** Re-runs gh; the holder's waiters see the token through set(). */
  private requestGhToken(): void {
    readGhToken(this.exec).then(
      (token) => this.holder.set(token, this.holder.getLogin()),
      (err: unknown) => this.log(`gh token refresh failed: ${err instanceof Error ? err.name : 'error'}`),
    );
  }

  /** Availability derived from the holder and, when a token is present, one cached discovery probe. */
  async status(): Promise<CopilotInferenceStatus> {
    const base: CopilotInferenceStatus = { state: 'available' };
    if (this.source !== undefined) base.source = this.source;
    const login = this.holder.getLogin();
    if (login !== undefined) base.login = login;
    if (this.holder.get() === undefined) return { ...base, state: 'signed-out', message: SIGNED_OUT_MESSAGE };
    if (this.lastFailure !== undefined && this.now() - this.lastFailure.at < AVAILABILITY_FAILURE_TTL_MS) {
      return { ...base, ...describeFailure(this.lastFailure.kind) };
    }
    try {
      await this.client.getBaseUrl();
      this.lastFailure = undefined;
      return base;
    } catch (err) {
      const kind = err instanceof CopilotApiError ? err.kind : 'unavailable';
      this.lastFailure = { kind, status: err instanceof CopilotApiError ? err.status : undefined, at: this.now() };
      return { ...base, ...describeFailure(kind) };
    }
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
