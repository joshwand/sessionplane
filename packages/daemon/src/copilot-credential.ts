// In-memory GitHub credential for Copilot inference. The token is never
// written to disk or logged; it lives only in this holder.

import { execFile } from 'node:child_process';

export const GH_COMMAND = 'gh';
export const GH_AUTH_TOKEN_ARGS: readonly string[] = ['auth', 'token', '--hostname', 'github.com'];
export const GH_TOKEN_TIMEOUT_MS = 5_000;
export const FRESH_TOKEN_TIMEOUT_MS = 5_000;
export const GH_MAX_OUTPUT_BYTES = 64 * 1024;

export type GhTokenErrorCode = 'gh-missing' | 'gh-not-logged-in' | 'gh-timeout' | 'gh-failed';

export class GhTokenError extends Error {
  constructor(
    readonly code: GhTokenErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'GhTokenError';
  }
}

export class FreshTokenTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`No fresh GitHub token arrived within ${timeoutMs} ms`);
    this.name = 'FreshTokenTimeoutError';
  }
}

export type CredentialListener = (token: string | undefined) => void;
export type FreshTokenRequester = () => void;

export class GitHubCredentialHolder {
  private token: string | undefined;
  private login: string | undefined;
  private readonly listeners = new Set<CredentialListener>();
  private readonly waiters = new Set<(token: string) => void>();
  private requester: FreshTokenRequester | undefined;
  private freshInflight: Promise<string> | undefined;

  get(): string | undefined {
    return this.token;
  }

  getLogin(): string | undefined {
    return this.login;
  }

  set(token: string, login?: string): void {
    const changed = token !== this.token;
    this.token = token;
    this.login = login;
    for (const w of [...this.waiters]) w(token);
    if (changed) this.notify();
  }

  clear(): void {
    if (this.token === undefined && this.login === undefined) return;
    this.token = undefined;
    this.login = undefined;
    this.notify();
  }

  /** Listener fires when the token value changes or is cleared. Returns an unsubscribe function. */
  onChange(listener: CredentialListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Registers what to do when a fresh token is wanted, for example notify the extension or re-run gh. */
  setFreshTokenRequester(requester: FreshTokenRequester | undefined): void {
    this.requester = requester;
  }

  /**
   * Asks the requester for a new token and resolves with the next token passed
   * to set(), which may equal the current one. Rejects on timeout.
   */
  requestFresh(timeoutMs: number = FRESH_TOKEN_TIMEOUT_MS): Promise<string> {
    if (this.freshInflight) return this.freshInflight;
    const promise = new Promise<string>((resolve, reject) => {
      const waiter = (token: string): void => {
        clearTimeout(timer);
        this.waiters.delete(waiter);
        resolve(token);
      };
      const timer = setTimeout(() => {
        this.waiters.delete(waiter);
        reject(new FreshTokenTimeoutError(timeoutMs));
      }, timeoutMs);
      this.waiters.add(waiter);
      try {
        this.requester?.();
      } catch (err) {
        clearTimeout(timer);
        this.waiters.delete(waiter);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
    this.freshInflight = promise;
    const clear = (): void => {
      if (this.freshInflight === promise) this.freshInflight = undefined;
    };
    promise.then(clear, clear);
    return promise;
  }

  private notify(): void {
    for (const l of [...this.listeners]) l(this.token);
  }
}

export type ExecFileFn = (
  file: string,
  args: readonly string[],
  options: { timeout: number; maxBuffer: number; encoding: 'utf8' },
) => Promise<{ stdout: string }>;

export const defaultExecFile: ExecFileFn = (file, args, options) =>
  new Promise((resolve, reject) => {
    execFile(file, [...args], options, (err, stdout) => {
      if (err) reject(err);
      else resolve({ stdout });
    });
  });

/** Reads the gh CLI token with execFile (no shell). Errors never include the token. */
export async function readGhToken(exec: ExecFileFn = defaultExecFile): Promise<string> {
  let stdout: string;
  try {
    ({ stdout } = await exec(GH_COMMAND, GH_AUTH_TOKEN_ARGS, {
      timeout: GH_TOKEN_TIMEOUT_MS,
      maxBuffer: GH_MAX_OUTPUT_BYTES,
      encoding: 'utf8',
    }));
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { killed?: boolean; code?: string | number; stderr?: string };
    if (e.code === 'ENOENT') {
      throw new GhTokenError('gh-missing', 'The gh CLI was not found; install it or switch the Copilot token source');
    }
    if (e.killed === true || e.code === 'ETIMEDOUT') {
      throw new GhTokenError('gh-timeout', `gh auth token did not finish within ${GH_TOKEN_TIMEOUT_MS} ms`);
    }
    if (typeof e.code === 'number') {
      throw new GhTokenError('gh-not-logged-in', 'gh is not logged in to github.com; run gh auth login');
    }
    throw new GhTokenError('gh-failed', 'gh auth token failed');
  }
  const token = stdout.trim();
  if (token.length === 0) {
    throw new GhTokenError('gh-not-logged-in', 'gh is not logged in to github.com; run gh auth login');
  }
  return token;
}
