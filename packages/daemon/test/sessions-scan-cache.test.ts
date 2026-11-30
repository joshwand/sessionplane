// B25: reading a session's status used to enumerate the whole store. Two
// defects made that worse than the TTL cache implies. First, concurrent
// callers each started their own scan (a stampede — one 70s daemon lifetime
// with one session running one turn produced 20 full scans). Second, the
// cache stamped its timestamp before the scan ran, so a scan that itself
// took longer than the TTL was stale on arrival and the very next reader
// re-triggered a scan to fetch what it had just been handed.

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

import { SessionService } from '../src/sessions.js';
import type { DaemonEnv } from '../src/env.js';
import type { SessionMeta, StoreScan } from '@sessionplane/transcript';

const root = mkdtempSync(join(tmpdir(), 'sessionplane-scan-cache-'));
const claudeDir = join(root, '.claude');
mkdirSync(join(claudeDir, 'projects'), { recursive: true });

const env: DaemonEnv = {
  claudeDir,
  claudeStateFile: join(root, '.claude.json'),
  stateDir: join(root, '.sessionplane'),
};

afterAll(() => rmSync(root, { recursive: true, force: true }));
afterEach(() => vi.restoreAllMocks());

const EMPTY_SCAN: StoreScan = { sessions: [], complete: true };

function fakeMeta(sessionId: string): SessionMeta {
  return {
    sessionId,
    transcriptPath: `/fake/${sessionId}.jsonl`,
    cwd: '/fake',
    title: sessionId,
    sizeBytes: 1,
    mtimeMs: 1,
    endedWithAssistant: true,
  };
}

describe('SessionService store-scan cache', () => {
  it('coalesces concurrent readers into a single store scan', async () => {
    const service = new SessionService(env);
    let calls = 0;
    let releaseScan: (() => void) | undefined;
    vi.spyOn(service.store, 'scanAllSessions').mockImplementation(async () => {
      calls++;
      await new Promise<void>((resolve) => {
        releaseScan = resolve;
      });
      return EMPTY_SCAN;
    });

    const readers = [service.listSessions(), service.listSessions(), service.listSessions()];
    // Let the readers reach the store call before releasing it, so all three
    // are genuinely racing the same cold cache rather than serialized by
    // microtask ordering.
    await Promise.resolve();
    await Promise.resolve();
    releaseScan?.();
    await Promise.all(readers);

    expect(calls).toBe(1);
    service.diffStats.dispose();
  });

  it('stamps the cache at scan completion, not at the call that started it', async () => {
    const service = new SessionService(env);
    let calls = 0;
    let now = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    vi.spyOn(service.store, 'scanAllSessions').mockImplementation(async () => {
      calls++;
      // Simulate a scan that itself takes longer than the 5s TTL, as B25's
      // measured 14.6-16.8s scans did against real store sizes.
      now = 6_000;
      return EMPTY_SCAN;
    });

    await service.listSessions();
    // Called again immediately after the slow scan lands, i.e. 0ms after
    // completion. A cache stamped pre-scan (at t=0) would already read as
    // 6000ms old against the 5000ms TTL and trigger a second scan for data
    // that was just fetched; a cache stamped post-scan (at t=6000) is fresh.
    await service.listSessions();

    expect(calls).toBe(1);
    service.diffStats.dispose();
  });

  it('does not hand a caller a scan that predates its own invalidate()', async () => {
    // Coalescing has to stop at an explicit invalidate(): a caller that
    // invalidates and immediately re-reads is doing so because something on
    // disk changed, and must not be served the answer from a scan that was
    // already running — and therefore reading the store — before that change.
    const service = new SessionService(env);
    let calls = 0;
    let releaseFirstScan: (() => void) | undefined;
    let scanCount = 0;
    vi.spyOn(service.store, 'scanAllSessions').mockImplementation(async () => {
      calls++;
      const thisScan = ++scanCount;
      if (thisScan === 1) {
        await new Promise<void>((resolve) => {
          releaseFirstScan = resolve;
        });
        // Distinguishable from the post-invalidate scan below, so a later
        // read can prove which one it actually answered from.
        return { sessions: [fakeMeta('stale')], complete: true };
      }
      return { sessions: [fakeMeta('fresh')], complete: true };
    });

    // Reader A starts a scan and stalls mid-flight, as if it had raced ahead
    // of a write that is about to happen.
    const readerA = service.listSessions();
    await Promise.resolve();

    // Something changes on disk and the cache is invalidated for it.
    service.invalidate();
    // Reader B arrives after the invalidate() and must not coalesce into
    // reader A's already-running, now-stale scan.
    const readerB = service.listSessions();

    // Reader B's own (post-invalidate) scan lands first; reader A's stale
    // scan is released and lands second. This is the ordering that stomped
    // the shared cache in review: a completion-side write with no generation
    // check would let the stale scan overwrite what reader B just found.
    const resultB = await readerB;
    releaseFirstScan?.();
    const resultA = await readerA;

    expect(calls).toBe(2);
    // Reader A still gets its own (stale) scan's honest answer — the guard
    // only stops that scan's answer from being written back for everyone
    // else, not from being a correct answer to the caller who asked for it.
    expect(resultA.map((s) => s.sessionId)).toEqual(['stale']);
    expect(resultB.map((s) => s.sessionId)).toEqual(['fresh']);

    // The late-landing stale scan must not have overwritten the cache with
    // pre-invalidate data: a third reader arriving well within the TTL has
    // to see the fresh answer, not get the stale one served back to it.
    const resultC = await service.listSessions();
    expect(calls).toBe(2);
    expect(resultC.map((s) => s.sessionId)).toEqual(['fresh']);

    service.diffStats.dispose();
  });
});
