/**
 * Process-control seam for a session's runner.
 *
 * Everything that replaces a session's runner process while keeping its
 * session id (quota fallback, manual provider switch, explicit restart)
 * goes through a RunnerProcessControl. The daemon's in-process
 * implementation is DaemonServer.replaceRunner: it stops the live runner
 * (bounded by a deadline), attaches a replacement under the same id with
 * the same permission mode, and replays buffered and queued turns.
 *
 * A per-session supervisor can implement the same interface (stop and
 * respawn the process it owns) without changing the RPC or UI layers,
 * which only call the daemon verbs built on top of it.
 */

/** Anything with the stop half of the runner contract. */
export interface StoppableRunner {
  stop(): Promise<void>;
}

export interface ReplaceRunnerOptions {
  /** Human-readable reason; included in failure reasons. */
  statusDetail: string;
  primaryModel?: string;
  subagentModel?: string;
  /**
   * Called as the last synchronous step of a completed replacement and on
   * every early exit, so the caller's in-flight claim clears at the same
   * tick the replacement becomes live.
   */
  releaseGuard: () => void;
}

export type ReplaceRunnerResult =
  | { ok: true; attachedSessionId: string }
  | { ok: false; reason: string };

export interface RunnerProcessControl {
  replaceRunner(sessionId: string, opts: ReplaceRunnerOptions): Promise<ReplaceRunnerResult>;
}

/**
 * Stop `runner`, giving up waiting after `deadlineMs`. A wedged process must
 * not hold up a replacement; callers make the superseded runner's callbacks
 * inert (runner epoch) before relying on this.
 */
export async function stopRunnerWithDeadline(runner: StoppableRunner, deadlineMs: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      runner.stop().catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, deadlineMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
