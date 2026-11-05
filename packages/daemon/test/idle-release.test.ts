import { describe, expect, it } from 'vitest';

import {
  DEFAULT_IDLE_RELEASE_GRACE_MS,
  IDLE_RELEASE_GRACE_ENV,
  IdleRelease,
  resolveIdleReleaseGraceMs,
} from '../src/idle-release.js';

const GRACE_MS = 1000;

/** Manual clock and timers; releasable is a set the test mutates. */
function harness(graceMs = GRACE_MS) {
  let now = 0;
  let nextHandle = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const releasable = new Set<string>();
  const released: Array<{ sessionId: string; idleMs: number }> = [];
  const tracker = new IdleRelease({
    graceMs,
    isReleasable: (id) => releasable.has(id),
    release: (sessionId, idleMs) => released.push({ sessionId, idleMs }),
    now: () => now,
    setTimer: (fn, ms) => {
      const handle = nextHandle++;
      timers.set(handle, { at: now + ms, fn });
      return handle;
    },
    clearTimer: (handle) => void timers.delete(handle as number),
  });
  const advance = (ms: number): void => {
    now += ms;
    for (const [handle, timer] of [...timers]) {
      if (timer.at <= now) {
        timers.delete(handle);
        timer.fn();
      }
    }
  };
  return { tracker, releasable, released, advance, timers };
}

describe('IdleRelease', () => {
  it('releases a releasable session after the grace period, reporting the idle duration', () => {
    const h = harness();
    h.releasable.add('s1');
    h.tracker.evaluate('s1');
    h.advance(GRACE_MS - 1);
    expect(h.released).toEqual([]);
    h.advance(1);
    expect(h.released).toEqual([{ sessionId: 's1', idleMs: GRACE_MS }]);
    expect(h.tracker.isArmed('s1')).toBe(false);
  });

  it('does not restart the timer when evaluated again while still releasable', () => {
    const h = harness();
    h.releasable.add('s1');
    h.tracker.evaluate('s1');
    h.advance(GRACE_MS / 2);
    h.tracker.evaluate('s1');
    h.advance(GRACE_MS / 2);
    expect(h.released).toHaveLength(1);
  });

  it('cancels when a condition becomes true (no longer releasable) during the grace period', () => {
    const h = harness();
    h.releasable.add('s1');
    h.tracker.evaluate('s1');
    h.advance(GRACE_MS / 2);
    h.releasable.delete('s1');
    h.tracker.evaluate('s1');
    expect(h.tracker.isArmed('s1')).toBe(false);
    h.advance(GRACE_MS * 2);
    expect(h.released).toEqual([]);
  });

  it('restarts the full grace period after a cancel and re-arm', () => {
    const h = harness();
    h.releasable.add('s1');
    h.tracker.evaluate('s1');
    h.advance(GRACE_MS - 1);
    h.releasable.delete('s1');
    h.tracker.evaluate('s1');
    h.releasable.add('s1');
    h.tracker.evaluate('s1');
    h.advance(GRACE_MS - 1);
    expect(h.released).toEqual([]);
    h.advance(1);
    expect(h.released).toHaveLength(1);
  });

  it('skips the release when the session stopped being releasable without an evaluate', () => {
    const h = harness();
    h.releasable.add('s1');
    h.tracker.evaluate('s1');
    h.releasable.delete('s1');
    h.advance(GRACE_MS);
    expect(h.released).toEqual([]);
  });

  it('cancel() drops a pending timer', () => {
    const h = harness();
    h.releasable.add('s1');
    h.tracker.evaluate('s1');
    h.tracker.cancel('s1');
    h.advance(GRACE_MS);
    expect(h.released).toEqual([]);
  });

  it('never arms when the grace period is 0', () => {
    const h = harness(0);
    h.releasable.add('s1');
    h.tracker.evaluate('s1');
    expect(h.timers.size).toBe(0);
    h.advance(DEFAULT_IDLE_RELEASE_GRACE_MS);
    expect(h.released).toEqual([]);
  });

  it('dispose() clears every pending timer', () => {
    const h = harness();
    h.releasable.add('s1');
    h.releasable.add('s2');
    h.tracker.evaluate('s1');
    h.tracker.evaluate('s2');
    h.tracker.dispose();
    expect(h.timers.size).toBe(0);
  });
});

describe('resolveIdleReleaseGraceMs', () => {
  it('defaults to 30 minutes', () => {
    expect(DEFAULT_IDLE_RELEASE_GRACE_MS).toBe(30 * 60 * 1000);
    expect(resolveIdleReleaseGraceMs({})).toBe(DEFAULT_IDLE_RELEASE_GRACE_MS);
  });

  it('accepts an env override, including 0 to disable', () => {
    expect(resolveIdleReleaseGraceMs({ [IDLE_RELEASE_GRACE_ENV]: '250' })).toBe(250);
    expect(resolveIdleReleaseGraceMs({ [IDLE_RELEASE_GRACE_ENV]: '0' })).toBe(0);
  });

  it('falls back to the default for invalid values', () => {
    expect(resolveIdleReleaseGraceMs({ [IDLE_RELEASE_GRACE_ENV]: '-5' })).toBe(DEFAULT_IDLE_RELEASE_GRACE_MS);
    expect(resolveIdleReleaseGraceMs({ [IDLE_RELEASE_GRACE_ENV]: 'abc' })).toBe(DEFAULT_IDLE_RELEASE_GRACE_MS);
  });
});
