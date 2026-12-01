// The disk derivation behind task rows for sessions no runner reports on, and
// the stat cache that keeps it off the hot path: sessions.list touches every
// session in a project, so an unchanged sidecar directory must cost one stat
// and no directory read.

import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { listSidecars } from '@sessionplane/transcript';

import {
  ColdTaskCache,
  SIDECAR_FRESHNESS_RECHECK_MS,
  SIDECAR_RUNNING_WINDOW_MS,
} from '../src/cold-tasks.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-cold-tasks-'));
const SESSION = 'cccccccc-1111-2222-3333-444444444444';
const EMPTY_SESSION = 'dddddddd-1111-2222-3333-444444444444';
const AGENT_WITH_META = 'b1010101010101010';
const AGENT_NO_META = 'b2020202020202020';
const TOOL_USE_WITH_META = 'toolu_cold_meta';

const LIVE_SESSION = 'eeeeeeee-1111-2222-3333-444444444444';
const LIVE_AGENT = 'b4040404040404040';

const transcriptPath = join(fixtureRoot, `${SESSION}.jsonl`);
const emptyTranscriptPath = join(fixtureRoot, `${EMPTY_SESSION}.jsonl`);
const subagentsDir = join(fixtureRoot, SESSION, 'subagents');
const liveTranscriptPath = join(fixtureRoot, `${LIVE_SESSION}.jsonl`);
const liveSidecar = join(fixtureRoot, LIVE_SESSION, 'subagents', `agent-${LIVE_AGENT}.jsonl`);

/** listSidecars with a call count, so a test can prove a readdir did not happen. */
function countingList(): typeof listSidecars & { calls: number } {
  const fn = (async (path: string) => {
    fn.calls += 1;
    return listSidecars(path);
  }) as typeof listSidecars & { calls: number };
  fn.calls = 0;
  return fn;
}

beforeAll(() => {
  writeFileSync(transcriptPath, '');
  writeFileSync(emptyTranscriptPath, '');
  mkdirSync(subagentsDir, { recursive: true });
  writeFileSync(join(subagentsDir, `agent-${AGENT_WITH_META}.jsonl`), '');
  writeFileSync(
    join(subagentsDir, `agent-${AGENT_WITH_META}.meta.json`),
    JSON.stringify({
      agentType: 'Explore',
      description: 'map the store',
      toolUseId: TOOL_USE_WITH_META,
      model: 'sonnet',
    }),
  );
  writeFileSync(join(subagentsDir, `agent-${AGENT_NO_META}.jsonl`), '');
  // Both of these stand for runs that are over. The cache reads a sidecar's
  // mtime to decide that, so the fixture states it rather than inheriting
  // whatever the clock said when the file was written.
  settle(join(subagentsDir, `agent-${AGENT_WITH_META}.jsonl`));
  settle(join(subagentsDir, `agent-${AGENT_NO_META}.jsonl`));

  writeFileSync(liveTranscriptPath, '');
  mkdirSync(join(fixtureRoot, LIVE_SESSION, 'subagents'), { recursive: true });
  writeFileSync(liveSidecar, '');
});

/** Backdate a sidecar past the running window, so it reads as finished. */
function settle(path: string): void {
  const at = new Date(Date.now() - SIDECAR_RUNNING_WINDOW_MS - 60_000);
  utimesSync(path, at, at);
}

/** Put the live fixture's sidecar back to just-written, as a growing one is. */
function touchLive(): void {
  const at = new Date();
  utimesSync(liveSidecar, at, at);
}

afterAll(() => {
  rmSync(fixtureRoot, { recursive: true, force: true });
});

describe('ColdTaskCache', () => {
  it('turns each sidecar into a closed transcript-origin row with no live metrics', async () => {
    const cache = new ColdTaskCache();
    expect(await cache.revalidate(SESSION, transcriptPath)).toBe(true);
    const tasks = [...(cache.peek(SESSION) ?? [])].sort((a, b) =>
      a.taskId.localeCompare(b.taskId),
    );
    expect(tasks).toEqual([
      {
        taskId: AGENT_WITH_META,
        toolUseId: TOOL_USE_WITH_META,
        kind: 'subagent',
        label: 'map the store',
        state: 'closed',
        origin: 'transcript',
        agentType: 'Explore',
        model: 'sonnet',
      },
      {
        taskId: AGENT_NO_META,
        kind: 'subagent',
        label: `subagent ${AGENT_NO_META.slice(0, 8)}`,
        state: 'closed',
        origin: 'transcript',
      },
    ]);
  });

  it('reads the directory once while its stat holds still', async () => {
    const list = countingList();
    const cache = new ColdTaskCache({ list });
    await cache.revalidate(SESSION, transcriptPath);
    expect(list.calls).toBe(1);
    await cache.revalidate(SESSION, transcriptPath);
    await cache.revalidate(SESSION, transcriptPath);
    expect(list.calls).toBe(1);
    expect(cache.peek(SESSION)?.length).toBe(2);
  });

  it('reads again once the directory stamp moves, and reports the change', async () => {
    const list = countingList();
    const cache = new ColdTaskCache({ list });
    expect(await cache.revalidate(SESSION, transcriptPath)).toBe(true);
    // A new sidecar is what really moves the directory's mtime; the explicit
    // stamp keeps the test off the filesystem's timestamp granularity.
    const added = 'b3030303030303030';
    writeFileSync(join(subagentsDir, `agent-${added}.jsonl`), '');
    const moved = new Date(Date.now() + 60_000);
    utimesSync(subagentsDir, moved, moved);
    expect(await cache.revalidate(SESSION, transcriptPath)).toBe(true);
    expect(list.calls).toBe(2);
    expect(cache.peek(SESSION)?.map((task) => task.taskId)).toContain(added);
    rmSync(join(subagentsDir, `agent-${added}.jsonl`));
    utimesSync(subagentsDir, moved, moved);
  });

  it('reports no rows for a session that has never delegated, without a directory read', async () => {
    const list = countingList();
    const cache = new ColdTaskCache({ list });
    expect(await cache.revalidate(EMPTY_SESSION, emptyTranscriptPath)).toBe(false);
    expect(list.calls).toBe(0);
    expect(cache.peek(EMPTY_SESSION)).toBeUndefined();
  });

  // A session SessionPlane only observes has no runner to say what is running, so
  // the sidecar's own mtime is the only witness: a file written moments ago
  // belongs to a subagent still at work. Without this the panel's Follow
  // output, which is gated on a running task, was permanently out of reach
  // for exactly the sessions that needed it.
  it('calls a sidecar written moments ago a running row, still with no live metrics', async () => {
    touchLive();
    const cache = new ColdTaskCache();
    expect(await cache.revalidate(LIVE_SESSION, liveTranscriptPath)).toBe(true);
    const task = cache.peek(LIVE_SESSION)?.[0];
    expect(task).toMatchObject({ taskId: LIVE_AGENT, state: 'running', origin: 'transcript' });
    // Nothing behind this row can be stopped, and nothing is reporting on it:
    // the promotion is about liveness only, and leaves the row read-only.
    expect(task?.stepCount).toBeUndefined();
    expect(task?.tokens).toBeUndefined();
    expect(task?.elapsedMs).toBeUndefined();
  });

  it('drops the row back to closed once the sidecar goes quiet, and says so', async () => {
    touchLive();
    let clock = Date.now();
    const list = countingList();
    const cache = new ColdTaskCache({ list, now: () => clock });
    await cache.revalidate(LIVE_SESSION, liveTranscriptPath);
    expect(cache.peek(LIVE_SESSION)?.[0]?.state).toBe('running');
    clock += SIDECAR_RUNNING_WINDOW_MS + SIDECAR_FRESHNESS_RECHECK_MS;
    expect(await cache.revalidate(LIVE_SESSION, liveTranscriptPath)).toBe(true);
    expect(cache.peek(LIVE_SESSION)?.[0]?.state).toBe('closed');
    // A sidecar growing never moves its directory's mtime, so none of this
    // came from reading the directory again — only the files already known.
    expect(list.calls).toBe(1);
  });

  it('re-reads the sidecar mtimes no more often than the recheck interval', async () => {
    touchLive();
    let clock = Date.now();
    const cache = new ColdTaskCache({ now: () => clock });
    await cache.revalidate(LIVE_SESSION, liveTranscriptPath);
    expect(cache.peek(LIVE_SESSION)?.[0]?.state).toBe('running');
    settle(liveSidecar);
    clock += SIDECAR_FRESHNESS_RECHECK_MS - 1;
    expect(await cache.revalidate(LIVE_SESSION, liveTranscriptPath)).toBe(false);
    expect(cache.peek(LIVE_SESSION)?.[0]?.state).toBe('running');
    clock += 2;
    expect(await cache.revalidate(LIVE_SESSION, liveTranscriptPath)).toBe(true);
    expect(cache.peek(LIVE_SESSION)?.[0]?.state).toBe('closed');
  });

  // The same freshness the rows are built from, asked about one session,
  // because it answers for the session itself as well: a parent whose child
  // is at work is not finished, and nothing else on disk says so.
  it('answers for a single session, and says no for one it has never seen', async () => {
    touchLive();
    let clock = Date.now();
    const cache = new ColdTaskCache({ now: () => clock });
    await cache.revalidate(LIVE_SESSION, liveTranscriptPath);
    expect(cache.hasRunningTasks(LIVE_SESSION)).toBe(true);
    // A session with rows, none of them running, is as settled as one with no
    // rows at all.
    await cache.revalidate(SESSION, transcriptPath);
    expect(cache.hasRunningTasks(SESSION)).toBe(false);
    expect(cache.hasRunningTasks(EMPTY_SESSION)).toBe(false);
    clock += SIDECAR_RUNNING_WINDOW_MS + SIDECAR_FRESHNESS_RECHECK_MS;
    await cache.revalidate(LIVE_SESSION, liveTranscriptPath);
    expect(cache.hasRunningTasks(LIVE_SESSION)).toBe(false);
  });

  it('forgets a session, so a removed one stops being carried', async () => {
    const cache = new ColdTaskCache();
    await cache.revalidate(SESSION, transcriptPath);
    expect(cache.peek(SESSION)).toBeDefined();
    cache.forget(SESSION);
    expect(cache.peek(SESSION)).toBeUndefined();
  });
});
