import { describe, expect, it } from 'vitest';
import { TaskRegistry, taskRegistryPath } from '../src/task-registry.js';
import { discoverCodexTasks } from '../src/codex-task-discovery.js';

const root = 'root';
function thread(id: string, parent: string | null, extra: Record<string, unknown> = {}) {
  return { id, parentThreadId: parent, source: { subAgent: { thread_spawn: { parent_thread_id: parent, depth: 1 } } }, status: { type: 'notLoaded' }, name: id, ...extra };
}
function pages(...responses: unknown[]) { let index = 0; return async (method: string, _params: unknown) => method === 'thread/read' ? { thread: { id: root, sessionId: 'group' } } : responses[index++] ?? { data: [] }; }

describe('discoverCodexTasks', () => {
  it('recovers current and legacy root → A → B → C metadata, including a late parent page', async () => {
    const a = thread('a', root, { status: { type: 'active' } });
    const b = thread('b', 'a', { parentThreadId: null });
    const c = thread('c', 'b', { source: { subAgent: { thread_spawn: { parent_thread_id: 'b', depth: 3 } } } });
    const found = await discoverCodexTasks(root, pages({ data: [c], nextCursor: 'later' }, { data: [a, b] }, { data: [] }));
    expect(found.discoveryComplete).toBe(true);
    expect(found.observations.map(item => item.providerTaskId)).toEqual(['a', 'b', 'c']);
    expect(found.observations.map(item => item.parent?.kind)).toEqual(['session', 'task', 'task']);
    expect(found.observations[0]).toMatchObject({ summary: { state: 'running' }, observation: 'live', transcript: { sessionId: 'a', threadId: 'a' } });
  });

  it('does not turn forks or housekeeping threads into tasks', async () => {
    const fork = { id: 'fork', forkedFromId: root, parentThreadId: null, source: 'cli', status: { type: 'notLoaded' } };
    const review = thread('review', root, { threadSource: 'subAgentReview', source: { subAgent: 'review' } });
    const memory = thread('memory', root, { source: { subAgent: 'memory_consolidation' } });
    const found = await discoverCodexTasks(root, pages({ data: [fork, review, memory] }, { data: [] }));
    expect(found).toEqual({ observations: [], discoveryComplete: true });
  });

  it('keeps conflicting or unknown parentage unresolved without attaching arbitrary orphans', async () => {
    const conflict = thread('bad', root, { source: { subAgent: { thread_spawn: { parent_thread_id: 'other', depth: 1 } } } });
    const child = thread('child', 'bad');
    const orphan = thread('orphan', null, { source: { subAgent: 'other' } });
    const found = await discoverCodexTasks(root, pages({ data: [conflict, child, orphan] }, { data: [] }));
    expect(found.discoveryComplete).toBe(false);
    expect(found.observations.map(item => item.providerTaskId)).toEqual(['bad', 'child']);
    expect(found.observations[0]!.parent).toBeUndefined();
    expect(found.observations[1]!.parent).toMatchObject({ kind: 'task', identity: { providerTaskId: 'bad' } });
  });

  it('uses the root session group only as explicit unresolved association, and rejects cycles and root records', async () => {
    const missing = thread('missing-parent', 'not-listed', { sessionId: 'group' });
    const a = thread('a', 'b', { sessionId: 'group' });
    const b = thread('b', 'a', { sessionId: 'group' });
    const returnedRoot = thread(root, root, { sessionId: 'group' });
    const found = await discoverCodexTasks(root, pages({ data: [missing, a, b, returnedRoot] }, { data: [] }));
    expect(found.discoveryComplete).toBe(false);
    expect(found.observations.map(item => item.providerTaskId)).toEqual(['a', 'b', 'missing-parent']);
    expect(found.observations.find(item => item.providerTaskId === 'missing-parent')!.parent).toMatchObject({ kind: 'task' });
    expect(found.observations.find(item => item.providerTaskId === 'a')!.parent).toBeUndefined();
    expect(found.observations.find(item => item.providerTaskId === 'b')!.parent).toBeUndefined();
  });

  it('does not trust a mismatched root read, treats filtered ancestors as incomplete, and projects duplicate statuses conservatively', async () => {
    let list = 0;
    const wrongRoot = async (method: string) => method === 'thread/read'
      ? { thread: { id: 'other-root', sessionId: 'group' } }
      : [{ data: [thread('group-only', null, { sessionId: 'group' })] }, { data: [] }][list++]!;
    expect(await discoverCodexTasks(root, wrongRoot)).toEqual({ observations: [], discoveryComplete: false });

    const child = thread('child', 'review', { sessionId: 'group' });
    const review = thread('review', root, { sessionId: 'group', source: { subAgent: 'review' } });
    const filtered = await discoverCodexTasks(root, pages({ data: [child, review] }, { data: [] }));
    expect(filtered).toMatchObject({ discoveryComplete: false, observations: [{ providerTaskId: 'child' }] });

    const active = thread('duplicate', root, { status: { type: 'active' } });
    const idle = thread('duplicate', root, { status: { type: 'idle' } });
    const conflict = await discoverCodexTasks(root, pages({ data: [active] }, { data: [idle] }));
    expect(conflict).toMatchObject({ discoveryComplete: false, observations: [{ summary: { state: 'closed' }, observation: 'unknown' }] });
  });

  it('walks deep ancestry iteratively', async () => {
    const depth = 2_000;
    const chain = Array.from({ length: depth }, (_, index) => thread(`node-${index}`, index === 0 ? root : `node-${index - 1}`));
    const found = await discoverCodexTasks(root, pages({ data: chain }, { data: [] }));
    expect(found).toMatchObject({ discoveryComplete: true });
    expect(found.observations).toHaveLength(depth);
  });

  it('marks bounded, repeated, malformed, and failed pagination incomplete while preserving sightings', async () => {
    const bounded = await discoverCodexTasks(root, pages({ data: [thread('a', root)], nextCursor: 'next' }), { maxPages: 1 });
    expect(bounded).toMatchObject({ discoveryComplete: false, observations: [{ providerTaskId: 'a' }] });
    const repeated = await discoverCodexTasks(root, pages({ data: [thread('a', root)], nextCursor: 'loop' }, { data: [], nextCursor: 'loop' }));
    expect(repeated.discoveryComplete).toBe(false);
    const malformed = await discoverCodexTasks(root, pages({ data: [null] }, { data: [] }));
    expect(malformed.discoveryComplete).toBe(false);
    const failed = await discoverCodexTasks(root, async () => { throw new Error('offline'); });
    expect(failed).toEqual({ observations: [], discoveryComplete: false });
  });

  it('has stable provider-qualified identity when a parent appears later', async () => {
    const first = await discoverCodexTasks(root, pages({ data: [thread('b', 'a', { sessionId: 'group' })] }, { data: [] }));
    // TaskRegistry's strict schema is also the adapter's identity contract.
    expect(first.observations[0]).toMatchObject({ rootSessionId: root, provider: 'codex', ownerSessionId: root, providerTaskId: 'b', executionId: null });
    const directory = mkdtempSync(join(tmpdir(), 'sessionplane-codex-task-discovery-'));
    try {
      const registry = new TaskRegistry(taskRegistryPath(directory)); await registry.load();
      const before = await registry.observe(first.observations[0]!);
      const later = await discoverCodexTasks(root, pages({ data: [thread('a', root), thread('b', 'a', { sessionId: 'group' })] }, { data: [] }));
      for (const observation of later.observations) await registry.observe(observation);
      expect(registry.get(before.ref)?.ref).toEqual(before.ref);
      expect(registry.get(before.ref)?.parentage).toBe('verified');
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });
});
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
