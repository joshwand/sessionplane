// IdleGovernor state machine: what keeps the daemon alive and what lets it go.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BUSY_RUNNER_STATUSES,
  IdleGovernor,
  type IdleGovernorOptions,
  type IdleWorkState,
} from '../src/idle.js';

const IDLE_MS = 1_000;
const CHECK_MS = 100;
const NEEDS_INPUT_HOLD_MS = 500;

const IDLE_STATE: IdleWorkState = { hasClients: false, hasRunningWork: false, hasNeedsInput: false };
const RUNNING_STATE: IdleWorkState = { hasClients: false, hasRunningWork: true, hasNeedsInput: false };
const NEEDS_INPUT_STATE: IdleWorkState = {
  hasClients: false,
  hasRunningWork: false,
  hasNeedsInput: true,
};
const CLIENT_STATE: IdleWorkState = { hasClients: true, hasRunningWork: false, hasNeedsInput: false };

function makeGovernor(getWorkState: () => IdleWorkState, extra: Partial<IdleGovernorOptions> = {}) {
  const exits: number[] = [];
  const governor = new IdleGovernor({
    getWorkState,
    onExit: () => exits.push(Date.now()),
    idleExitMs: IDLE_MS,
    checkIntervalMs: CHECK_MS,
    ...extra,
  });
  return { governor, exits };
}

describe('IdleGovernor', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('treats starting, running and needs-input as live work', () => {
    expect([...BUSY_RUNNER_STATUSES].sort()).toEqual(['needs-input', 'running', 'starting']);
    expect(BUSY_RUNNER_STATUSES.has('idle')).toBe(false);
    expect(BUSY_RUNNER_STATUSES.has('exited')).toBe(false);
  });

  it('exits after the grace window with nothing busy', () => {
    const { governor, exits } = makeGovernor(() => IDLE_STATE);
    governor.start();
    vi.advanceTimersByTime(IDLE_MS / 2);
    expect(exits).toHaveLength(0);
    vi.advanceTimersByTime(IDLE_MS);
    expect(exits).toHaveLength(1);
  });

  it('never exits while a runner is running, however long that lasts', () => {
    const { governor, exits } = makeGovernor(() => RUNNING_STATE);
    governor.start();
    vi.advanceTimersByTime(IDLE_MS * 10);
    expect(exits).toHaveLength(0);
  });

  it('never exits while a client is connected, however long that lasts', () => {
    const { governor, exits } = makeGovernor(() => CLIENT_STATE);
    governor.start();
    vi.advanceTimersByTime(IDLE_MS * 10);
    expect(exits).toHaveLength(0);
  });

  it('restarts the clock when the daemon goes busy again', () => {
    let state = IDLE_STATE;
    const { governor, exits } = makeGovernor(() => state);
    governor.start();
    vi.advanceTimersByTime(IDLE_MS * 0.9);
    state = RUNNING_STATE;
    vi.advanceTimersByTime(CHECK_MS);
    state = IDLE_STATE;
    // Only the partial window before the busy spell has elapsed since idle.
    vi.advanceTimersByTime(IDLE_MS * 0.9);
    expect(exits).toHaveLength(0);
    vi.advanceTimersByTime(IDLE_MS);
    expect(exits).toHaveLength(1);
  });

  it('fires at most once', () => {
    const { governor, exits } = makeGovernor(() => IDLE_STATE);
    governor.start();
    vi.advanceTimersByTime(IDLE_MS * 5);
    governor.tick();
    expect(exits).toHaveLength(1);
  });

  it('stop() cancels the pending exit', () => {
    const { governor, exits } = makeGovernor(() => IDLE_STATE);
    governor.start();
    governor.stop();
    vi.advanceTimersByTime(IDLE_MS * 5);
    expect(exits).toHaveLength(0);
  });

  it('retireWhenIdle exits immediately when already idle', () => {
    const { governor, exits } = makeGovernor(() => IDLE_STATE);
    governor.start();
    governor.retireWhenIdle();
    expect(governor.retirementRequested).toBe(true);
    expect(exits).toHaveLength(1);
  });

  it('retireWhenIdle waits for live work to finish, then skips the grace window', () => {
    let state = RUNNING_STATE;
    const { governor, exits } = makeGovernor(() => state);
    governor.start();
    governor.retireWhenIdle();
    vi.advanceTimersByTime(IDLE_MS * 3);
    expect(exits).toHaveLength(0);
    state = IDLE_STATE;
    vi.advanceTimersByTime(CHECK_MS);
    expect(exits).toHaveLength(1);
  });

  describe('needs-input hold ceiling', () => {
    it('blocks idle exit before the ceiling elapses', () => {
      const { governor, exits } = makeGovernor(() => NEEDS_INPUT_STATE, {
        needsInputHoldMs: NEEDS_INPUT_HOLD_MS,
      });
      governor.start();
      // Well past idleExitMs, but the needs-input ceiling has not elapsed yet.
      vi.advanceTimersByTime(NEEDS_INPUT_HOLD_MS - CHECK_MS);
      expect(exits).toHaveLength(0);
    });

    it('releases the block once the ceiling elapses, then exits after the grace window', () => {
      const { governor, exits } = makeGovernor(() => NEEDS_INPUT_STATE, {
        needsInputHoldMs: NEEDS_INPUT_HOLD_MS,
      });
      governor.start();
      vi.advanceTimersByTime(NEEDS_INPUT_HOLD_MS + CHECK_MS);
      expect(exits).toHaveLength(0);
      // Idle clock starts only once the ceiling has released the hold.
      vi.advanceTimersByTime(IDLE_MS);
      expect(exits).toHaveLength(1);
    });

    it('a running runner still blocks past the needs-input ceiling', () => {
      const { governor, exits } = makeGovernor(() => RUNNING_STATE, {
        needsInputHoldMs: NEEDS_INPUT_HOLD_MS,
      });
      governor.start();
      vi.advanceTimersByTime(NEEDS_INPUT_HOLD_MS * 5);
      expect(exits).toHaveLength(0);
    });

    it('a client connection resets the hold', () => {
      let state: IdleWorkState = NEEDS_INPUT_STATE;
      const { governor, exits } = makeGovernor(() => state, {
        needsInputHoldMs: NEEDS_INPUT_HOLD_MS,
      });
      governor.start();
      // Most of the way through the hold...
      vi.advanceTimersByTime(NEEDS_INPUT_HOLD_MS - CHECK_MS);
      expect(exits).toHaveLength(0);
      // ...then a client connects, resetting the needs-input clock.
      state = CLIENT_STATE;
      vi.advanceTimersByTime(CHECK_MS);
      state = NEEDS_INPUT_STATE;
      // If the hold had not reset, this would already be past the ceiling.
      vi.advanceTimersByTime(NEEDS_INPUT_HOLD_MS - CHECK_MS);
      expect(exits).toHaveLength(0);
    });
  });
});
