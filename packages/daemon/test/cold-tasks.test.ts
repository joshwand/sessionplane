// The disk derivation behind task rows for sessions no runner reports on, and
// the stat cache that keeps it off the hot path: sessions.list touches every
// session in a project, so an unchanged sidecar directory must cost one stat
// and no directory read.

import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { listSidecars } from '@vsagent/transcript';

import { ColdTaskCache } from '../src/cold-tasks.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'vsagent-cold-tasks-'));
const SESSION = 'cccccccc-1111-2222-3333-444444444444';
const EMPTY_SESSION = 'dddddddd-1111-2222-3333-444444444444';
const AGENT_WITH_META = 'b1010101010101010';
const AGENT_NO_META = 'b2020202020202020';
const TOOL_USE_WITH_META = 'toolu_cold_meta';

const transcriptPath = join(fixtureRoot, `${SESSION}.jsonl`);
const emptyTranscriptPath = join(fixtureRoot, `${EMPTY_SESSION}.jsonl`);
const subagentsDir = join(fixtureRoot, SESSION, 'subagents');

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
});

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

  it('forgets a session, so a removed one stops being carried', async () => {
    const cache = new ColdTaskCache();
    await cache.revalidate(SESSION, transcriptPath);
    expect(cache.peek(SESSION)).toBeDefined();
    cache.forget(SESSION);
    expect(cache.peek(SESSION)).toBeUndefined();
  });
});
