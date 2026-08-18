// The feed's sidecar watcher: subagent conversations that appear or grow
// after the snapshot was taken reach items the reducer already emitted.
//
// Everything here drives the feed's own hooks (refreshSidecars, notifySidecarChange,
// drain) rather than waiting on fs.watch, which on a temp-dir session copy can
// take longer to fire than any reasonable test timeout.

import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ChatItem } from '@vsagent/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SessionFeed } from '../src/feed.js';

const SESSION_ID = 'bbbbbbbb-1111-2222-3333-444444444444';
const AGENT_ID = 'a1b2c3d4e5f6';
const TOOL_USE_ID = 'toolu_sidecar_1';

interface Fixture {
  root: string;
  transcriptPath: string;
  subagentsDir: string;
  sidecarPath: string;
  metaPath: string;
}

const fixtures: string[] = [];

function makeFixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'vsagent-feed-sidecars-'));
  fixtures.push(root);
  const transcriptPath = join(root, `${SESSION_ID}.jsonl`);
  const subagentsDir = join(root, SESSION_ID, 'subagents');
  return {
    root,
    transcriptPath,
    subagentsDir,
    sidecarPath: join(subagentsDir, `agent-${AGENT_ID}.jsonl`),
    metaPath: join(subagentsDir, `agent-${AGENT_ID}.meta.json`),
  };
}

afterEach(() => {
  for (const root of fixtures.splice(0)) rmSync(root, { recursive: true, force: true });
  vi.useRealTimers();
});

function line(obj: object): string {
  return JSON.stringify(obj) + '\n';
}

function userPrompt(uuid: string, parent: string | null, text: string): string {
  return line({
    type: 'user',
    uuid,
    parentUuid: parent,
    sessionId: SESSION_ID,
    timestamp: '2026-08-18T00:00:00.000Z',
    message: { role: 'user', content: text },
  });
}

function agentCall(uuid: string, parent: string): string {
  return line({
    type: 'assistant',
    uuid,
    parentUuid: parent,
    sessionId: SESSION_ID,
    timestamp: '2026-08-18T00:00:01.000Z',
    message: {
      role: 'assistant',
      content: [
        {
          type: 'tool_use',
          id: TOOL_USE_ID,
          name: 'Task',
          input: { description: 'look around', prompt: 'go' },
        },
      ],
    },
  });
}

function agentResult(uuid: string, parent: string): string {
  return line({
    type: 'user',
    uuid,
    parentUuid: parent,
    sessionId: SESSION_ID,
    timestamp: '2026-08-18T00:00:02.000Z',
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: TOOL_USE_ID, content: 'done' }],
    },
  });
}

/** One assistant turn inside the sidecar transcript. */
function sidecarTurn(uuid: string, parent: string | null, text: string): string {
  return line({
    type: 'assistant',
    uuid,
    parentUuid: parent,
    isSidechain: true,
    sessionId: SESSION_ID,
    timestamp: '2026-08-18T00:00:03.000Z',
    message: { role: 'assistant', content: [{ type: 'text', text }] },
  });
}

function writeSidecar(fx: Fixture, text: string): void {
  mkdirSync(fx.subagentsDir, { recursive: true });
  writeFileSync(fx.sidecarPath, sidecarTurn('s1', null, text));
  writeFileSync(
    fx.metaPath,
    JSON.stringify({
      toolUseId: TOOL_USE_ID,
      agentId: AGENT_ID,
      agentType: 'Explore',
      description: 'look around',
      model: 'opus',
    }),
  );
}

function collector(): { events: ChatItem[]; onAppend: (i: ChatItem) => void; onReplace: (i: ChatItem) => void } {
  const events: ChatItem[] = [];
  return {
    events,
    onAppend: () => undefined,
    onReplace: (item) => {
      events.push(item);
    },
  };
}

describe('SessionFeed sidecar watcher', () => {
  it('upgrades a folded tool item to a subagent lane when the sidecar appears', async () => {
    const fx = makeFixture();
    writeFileSync(fx.transcriptPath, userPrompt('u1', null, 'delegate please'));
    appendFileSync(fx.transcriptPath, agentCall('a1', 'u1'));
    appendFileSync(fx.transcriptPath, agentResult('u2', 'a1'));

    const feed = new SessionFeed(fx.transcriptPath);
    const items = await feed.start();
    // No sidecar on disk at snapshot time: the Agent call folds to a tool row.
    const folded = items.find((i) => i.kind === 'tool');
    expect(folded).toBeDefined();

    const seen = collector();
    feed.subscribe(seen);

    writeSidecar(fx, 'found it');
    await feed.refreshSidecars();

    expect(seen.events).toHaveLength(1);
    const replaced = seen.events[0];
    expect(replaced?.kind).toBe('subagent');
    if (replaced?.kind !== 'subagent') return;
    expect(replaced.id).toBe(folded?.id);
    expect(replaced.agentId).toBe(AGENT_ID);
    expect(replaced.agentType).toBe('Explore');
    expect(replaced.model).toBe('opus');
    expect(replaced.items.some((i) => i.kind === 'assistant-text')).toBe(true);
    // The lane replaced the tool row in place rather than being appended.
    expect(feed.subagentsCache?.get(TOOL_USE_ID)?.agentId).toBe(AGENT_ID);
    feed.dispose();
  });

  it('refreshes an existing lane when its sidecar grows', async () => {
    const fx = makeFixture();
    writeFileSync(fx.transcriptPath, userPrompt('u1', null, 'delegate please'));
    appendFileSync(fx.transcriptPath, agentCall('a1', 'u1'));
    appendFileSync(fx.transcriptPath, agentResult('u2', 'a1'));
    writeSidecar(fx, 'starting');

    const feed = new SessionFeed(fx.transcriptPath);
    const items = await feed.start();
    const lane = items.find((i) => i.kind === 'subagent');
    expect(lane?.kind).toBe('subagent');
    if (lane?.kind !== 'subagent') return;
    const summaryBefore = lane.summary;
    expect(lane.items).toHaveLength(1);

    const seen = collector();
    feed.subscribe(seen);

    appendFileSync(fx.sidecarPath, sidecarTurn('s2', 's1', 'ran a command'));
    await feed.refreshSidecars();

    expect(seen.events).toHaveLength(1);
    const replaced = seen.events[0];
    expect(replaced?.kind).toBe('subagent');
    if (replaced?.kind !== 'subagent') return;
    expect(replaced.id).toBe(lane.id);
    expect(replaced.items).toHaveLength(2);
    expect(replaced.summary).not.toEqual(summaryBefore);
    feed.dispose();
  });

  it('leaves an unchanged sidecar unread', async () => {
    const fx = makeFixture();
    writeFileSync(fx.transcriptPath, userPrompt('u1', null, 'delegate please'));
    appendFileSync(fx.transcriptPath, agentCall('a1', 'u1'));
    appendFileSync(fx.transcriptPath, agentResult('u2', 'a1'));
    writeSidecar(fx, 'aaaaaaa');
    // Pin the timestamps to a whole second so restoring them below reproduces
    // the same mtime exactly, sub-millisecond fraction included.
    const pinned = new Date('2026-08-18T00:00:00.000Z');
    utimesSync(fx.sidecarPath, pinned, pinned);

    const feed = new SessionFeed(fx.transcriptPath);
    const items = await feed.start();
    const lane = items.find((i) => i.kind === 'subagent');
    if (lane?.kind !== 'subagent') throw new Error('expected a subagent lane');
    expect(lane.items[0]).toMatchObject({ kind: 'assistant-text', text: 'aaaaaaa' });

    const seen = collector();
    feed.subscribe(seen);

    // Rewrite the sidecar with different text of the same byte length and put
    // the timestamps back: the fingerprint is unchanged, so a feed that
    // reloaded on every event would show the new text and one that diffs
    // fingerprints would not.
    const sizeBefore = statSync(fx.sidecarPath).size;
    writeFileSync(fx.sidecarPath, sidecarTurn('s1', null, 'bbbbbbb'));
    utimesSync(fx.sidecarPath, pinned, pinned);
    expect(statSync(fx.sidecarPath).size).toBe(sizeBefore);

    await feed.refreshSidecars();

    expect(seen.events).toHaveLength(0);
    expect(lane.items[0]).toMatchObject({ text: 'aaaaaaa' });
    feed.dispose();
  });

  it('feeds a sidecar that beat its tool_use record into the map for the later fold', async () => {
    const fx = makeFixture();
    writeFileSync(fx.transcriptPath, userPrompt('u1', null, 'delegate please'));

    const feed = new SessionFeed(fx.transcriptPath);
    await feed.start();

    const seen = collector();
    feed.subscribe(seen);

    writeSidecar(fx, 'found it');
    await feed.refreshSidecars();
    // Nothing rendered yet: there is no Agent call to attach to.
    expect(seen.events).toHaveLength(0);
    expect(feed.subagentsCache?.has(TOOL_USE_ID)).toBe(true);

    appendFileSync(fx.transcriptPath, agentCall('a1', 'u1'));
    appendFileSync(fx.transcriptPath, agentResult('u2', 'a1'));
    await feed.drain();

    const lane = (await feed.start()).find((i) => i.kind === 'subagent');
    expect(lane?.kind).toBe('subagent');
    if (lane?.kind !== 'subagent') return;
    expect(lane.agentId).toBe(AGENT_ID);
    expect(lane.items.some((i) => i.kind === 'assistant-text')).toBe(true);
    feed.dispose();
  });

  it('coalesces a burst of sidecar events into one refresh', () => {
    vi.useFakeTimers();
    const fx = makeFixture();
    writeFileSync(fx.transcriptPath, userPrompt('u1', null, 'delegate please'));

    const feed = new SessionFeed(fx.transcriptPath, { sidecarDebounceMs: 1000 });
    const refresh = vi.spyOn(feed, 'refreshSidecars').mockResolvedValue(undefined);

    feed.notifySidecarChange();
    vi.advanceTimersByTime(400);
    feed.notifySidecarChange();
    vi.advanceTimersByTime(400);
    feed.notifySidecarChange();
    vi.advanceTimersByTime(999);
    expect(refresh).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(refresh).toHaveBeenCalledTimes(1);

    // A later event still gets its own refresh.
    feed.notifySidecarChange();
    vi.advanceTimersByTime(1000);
    expect(refresh).toHaveBeenCalledTimes(2);

    feed.dispose();
  });
});
