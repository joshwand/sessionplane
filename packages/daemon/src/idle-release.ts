// Timer bookkeeping for releasing idle runners. A runner with nothing keeping
// it alive (no turn, background task, permission, switch, or subscriber) gets a
// grace timer; any event that makes it busy again cancels the timer. The
// server supplies the eligibility probe and the release action, and tests
// inject the clock and timer functions.

/** Default grace period before an unreferenced idle runner is stopped. */
export const DEFAULT_IDLE_RELEASE_GRACE_MS = 30 * 60 * 1000;

/** Env var overriding the idle-release grace period in milliseconds; 0 disables release. */
export const IDLE_RELEASE_GRACE_ENV = 'SESSIONPLANE_IDLE_RELEASE_GRACE_MS';

/** Grace period from the environment: a non-negative integer, else the default. */
export function resolveIdleReleaseGraceMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env[IDLE_RELEASE_GRACE_ENV];
  if (raw === undefined || raw.trim() === '') return DEFAULT_IDLE_RELEASE_GRACE_MS;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 ? value : DEFAULT_IDLE_RELEASE_GRACE_MS;
}

export interface IdleReleaseOptions {
  /** Grace period in ms; 0 disables release entirely. */
  graceMs: number;
  /** True while the session has an attached runner with nothing keeping it alive. */
  isReleasable: (sessionId: string) => boolean;
  /** Called when the grace period expires and the session is still releasable. */
  release: (sessionId: string, idleMs: number) => void;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

interface Armed {
  handle: unknown;
  since: number;
}

export class IdleRelease {
  private readonly armed = new Map<string, Armed>();
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(private readonly options: IdleReleaseOptions) {
    this.now = options.now ?? Date.now;
    this.setTimer = options.setTimer ?? ((fn, ms) => {
      const handle = setTimeout(fn, ms);
      handle.unref();
      return handle;
    });
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  }

  /** Arms the timer if the session just became releasable, cancels it if it no longer is. */
  evaluate(sessionId: string): void {
    if (this.options.graceMs <= 0) return;
    if (!this.options.isReleasable(sessionId)) {
      this.cancel(sessionId);
      return;
    }
    if (this.armed.has(sessionId)) return;
    const since = this.now();
    const handle = this.setTimer(() => this.expire(sessionId), this.options.graceMs);
    this.armed.set(sessionId, { handle, since });
  }

  cancel(sessionId: string): void {
    const entry = this.armed.get(sessionId);
    if (entry === undefined) return;
    this.clearTimer(entry.handle);
    this.armed.delete(sessionId);
  }

  isArmed(sessionId: string): boolean {
    return this.armed.has(sessionId);
  }

  dispose(): void {
    for (const entry of this.armed.values()) this.clearTimer(entry.handle);
    this.armed.clear();
  }

  private expire(sessionId: string): void {
    const entry = this.armed.get(sessionId);
    if (entry === undefined) return;
    this.armed.delete(sessionId);
    if (!this.options.isReleasable(sessionId)) return;
    this.options.release(sessionId, this.now() - entry.since);
  }
}
