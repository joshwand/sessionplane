// Idle self-exit policy. The daemon outlives the editor, so it must decide on
// its own when it is no longer worth keeping alive — without ever killing a
// turn that is still in flight.

import { envInt } from './env.js';
import type { RunnerStatus } from './runners/runner.js';

/**
 * Runner states that count as live work. `starting` and `running` are mid-turn;
 * `needs-input` holds a parked permission promise that a user still owes an
 * answer to. `idle`, `error` and `exited` runners can be recreated from the
 * transcript by sessions.resume, so they do not hold the daemon open.
 */
export const BUSY_RUNNER_STATUSES: ReadonlySet<RunnerStatus> = new Set<RunnerStatus>([
  'starting',
  'running',
  'needs-input',
]);

/** How long the daemon must sit with no clients and no live work before exiting. */
export const IDLE_EXIT_MS = 45 * 60 * 1000;

/** How often the idle predicate is re-evaluated. */
export const IDLE_CHECK_INTERVAL_MS = 60_000;

/**
 * A runner parked in needs-input with zero connected clients has no one left
 * who can answer its permission prompt, so it only holds the daemon open for
 * this long before the governor stops treating it as live work — past the
 * ceiling, the daemon is free to idle-exit on its usual schedule, and the
 * runner (and its pending permission decision) is recovered from the
 * transcript the next time a client calls sessions.resume. starting/running
 * runners are never subject to this ceiling: they block idle exit for as long
 * as they run. Defaults to the old blanket idle cap (4 hours);
 * env-overridable via SESSIONPLANE_NEEDS_INPUT_HOLD_MS like IDLE_EXIT_MS.
 */
export const NEEDS_INPUT_HOLD_MS = 4 * 60 * 60 * 1000;

/** Granular busy signal the governor needs to apply the needs-input ceiling. */
export interface IdleWorkState {
  /** True while any client is connected. */
  hasClients: boolean;
  /** True while any runner is starting or running: blocks idle exit unconditionally. */
  hasRunningWork: boolean;
  /** True while any runner is parked in needs-input. */
  hasNeedsInput: boolean;
}

export interface IdleGovernorOptions {
  /** Current busy signal, re-read on every tick. */
  getWorkState: () => IdleWorkState;
  /** Called once, when the daemon has been idle for the whole grace window. */
  onExit: () => void;
  idleExitMs?: number;
  /** Ceiling on how long a needs-input-only, zero-client state blocks idle exit. */
  needsInputHoldMs?: number;
  checkIntervalMs?: number;
  now?: () => number;
}

/**
 * Fires onExit after the daemon has been continuously idle for the grace
 * window. Any busy moment resets the clock. A needs-input runner with no
 * clients attached is a special case: it blocks the clock too, but only up to
 * needsInputHoldMs, after which it stops counting as busy (starting/running
 * runners have no such ceiling). Timer and clock are injectable so the state
 * machine is testable without waiting on real time.
 */
export class IdleGovernor {
  private readonly getWorkState: () => IdleWorkState;
  private readonly onExit: () => void;
  private readonly idleExitMs: number;
  private readonly needsInputHoldMs: number;
  private readonly checkIntervalMs: number;
  private readonly now: () => number;
  private idleSince: number | undefined;
  /** When the current unbroken needs-input-only, zero-client spell began. */
  private needsInputSince: number | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private fired = false;
  private retiring = false;

  constructor(options: IdleGovernorOptions) {
    this.getWorkState = options.getWorkState;
    this.onExit = options.onExit;
    this.idleExitMs = options.idleExitMs ?? envInt('SESSIONPLANE_IDLE_EXIT_MS') ?? IDLE_EXIT_MS;
    this.needsInputHoldMs =
      options.needsInputHoldMs ?? envInt('SESSIONPLANE_NEEDS_INPUT_HOLD_MS') ?? NEEDS_INPUT_HOLD_MS;
    this.checkIntervalMs = options.checkIntervalMs ?? IDLE_CHECK_INTERVAL_MS;
    this.now = options.now ?? Date.now;
  }

  /** Grace window currently in force; a retiring daemon exits at the first idle tick. */
  private get graceMs(): number {
    return this.retiring ? 0 : this.idleExitMs;
  }

  start(): void {
    if (this.timer !== undefined) return;
    this.timer = setInterval(() => this.tick(), this.checkIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer === undefined) return;
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /**
   * Hand the daemon its retirement notice: it keeps serving until the current
   * work drains, then exits at the next check instead of waiting out the full
   * grace window. Backs the daemon.shutdown {whenIdle} request.
   */
  retireWhenIdle(): void {
    this.retiring = true;
    this.tick();
  }

  get retirementRequested(): boolean {
    return this.retiring;
  }

  /** Evaluates the predicate once. Exposed for tests and for retireWhenIdle. */
  tick(): void {
    if (this.fired) return;
    const now = this.now();
    const state = this.getWorkState();

    if (state.hasClients || state.hasRunningWork) {
      // A client, or a mid-turn runner, is an unconditional block: reset both
      // clocks so a subsequent needs-input-only spell starts its ceiling
      // fresh.
      this.idleSince = undefined;
      this.needsInputSince = undefined;
      return;
    }

    if (state.hasNeedsInput) {
      if (this.needsInputSince === undefined) this.needsInputSince = now;
      if (now - this.needsInputSince < this.needsInputHoldMs) {
        // Still within the hold: treated as busy for idle-exit purposes.
        this.idleSince = undefined;
        return;
      }
      // Ceiling elapsed: fall through and let the ordinary idle clock run as
      // if there were no live work at all.
    } else {
      this.needsInputSince = undefined;
    }

    if (this.idleSince === undefined) this.idleSince = now;
    if (now - this.idleSince < this.graceMs) return;
    this.fired = true;
    this.stop();
    this.onExit();
  }
}
