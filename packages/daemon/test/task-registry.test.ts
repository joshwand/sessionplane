import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { TaskRegistry, TaskRegistryError, taskRegistryPath, type TaskObservation } from '../src/task-registry.js';

const root = 'root';
function observation(overrides: Partial<TaskObservation> = {}): TaskObservation {
  return {
    rootSessionId: root, provider: 'claude', ownerSessionId: 'owner-a', providerTaskId: 'same-id', executionId: 'run-1',
    summary: { taskId: 'same-id', kind: 'subagent', label: 'task', state: 'running' }, ...overrides,
  };
}
async function registry(options: ConstructorParameters<typeof TaskRegistry>[1] = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'vsagent-task-registry-'));
  return new TaskRegistry(taskRegistryPath(dir), options);
}

describe('TaskRegistry', () => {
  it('deduplicates sightings but separates owners and retry executions durably', async () => {
    const first = await registry();
    const original = await first.observe(observation());
    expect((await first.observe(observation({ observation: 'historical' }))).ref).toEqual(original.ref);
    const otherOwner = await first.observe(observation({ ownerSessionId: 'owner-b' }));
    const retry = await first.observe(observation({ executionId: 'run-2' }));
    const unknown = await first.observe(observation({ providerTaskId: 'unknown', executionId: null }));
    expect(new Set([original.ref.taskKey, otherOwner.ref.taskKey, retry.ref.taskKey, unknown.ref.taskKey]).size).toBe(4);
    await first.remove(otherOwner.ref);
    expect((await first.observe(observation({ ownerSessionId: 'owner-b' }))).ref).toEqual(otherOwner.ref);
    const restarted = new TaskRegistry(first.path); await restarted.load();
    expect(restarted.list(root).nodes.map((node) => node.ref.taskKey)).toContain(original.ref.taskKey);
    expect(restarted.get(original.ref)?.control.canStop).toBe(false);
    expect(restarted.get(original.ref)?.observation).not.toBe('live');
  });

  it('keeps a child visible before its parent and promotes the retained ancestor stub', async () => {
    const store = await registry();
    const parent = { provider: 'claude', ownerSessionId: 'owner-a', providerTaskId: 'parent', executionId: 'p1' };
    const child = await store.observe(observation({ providerTaskId: 'child', parent: { kind: 'task', rootSessionId: root, identity: parent } }));
    expect(child.parentage).toBe('unresolved');
    expect(store.list(root).nodes).toHaveLength(2);
    const actualParent = await store.observe(observation({ ...parent, summary: { taskId: 'parent', kind: 'subagent', label: 'parent', state: 'ok' } }));
    expect(store.get(child.ref)?.parentage).toBe('verified');
    await store.remove(actualParent.ref);
    expect(store.get(actualParent.ref)?.summary.state).toBe('ok');
    expect(store.get(actualParent.ref)?.control.canStop).toBe(false);
  });

  it('rejects cross-root and cyclic edges without changing either task lifecycle', async () => {
    const store = await registry();
    const a = await store.observe(observation({ providerTaskId: 'a', parent: { kind: 'session', sessionId: root } }));
    const b = await store.observe(observation({ providerTaskId: 'b', parent: { kind: 'task', rootSessionId: root, identity: { provider: 'claude', ownerSessionId: 'owner-a', providerTaskId: 'a', executionId: 'run-1' } } }));
    const cycle = await store.observe(observation({ providerTaskId: 'a', parent: { kind: 'task', rootSessionId: root, identity: { provider: 'claude', ownerSessionId: 'owner-a', providerTaskId: 'b', executionId: 'run-1' } }, summary: { taskId: 'a', kind: 'subagent', label: 'a', state: 'ok' } }));
    expect(cycle.parent).toBeNull();
    expect(store.get(b.ref)?.summary.state).toBe('running');
    const cross = await store.observe(observation({ providerTaskId: 'cross', parent: { kind: 'task', rootSessionId: 'another-root', identity: { provider: 'claude', providerTaskId: 'x', executionId: 'x' } } }));
    expect(cross.parent).toBeNull();
    expect(store.get(a.ref)?.summary.state).toBe('ok');
  });

  it('walks deep parent chains iteratively without a depth cap', async () => {
    const store = await registry({ persist: async () => {} });
    let previous: { provider: string; ownerSessionId: string; providerTaskId: string; executionId: string } | undefined;
    let leaf;
    for (let index = 0; index < 300; index++) {
      const providerTaskId = `deep-${index}`;
      leaf = await store.observe(observation({ providerTaskId, executionId: providerTaskId, parent: previous && { kind: 'task', rootSessionId: root, identity: previous } }));
      previous = { provider: 'claude', ownerSessionId: 'owner-a', providerTaskId, executionId: providerTaskId };
    }
    expect(leaf!.parentage).toBe('verified');
    expect(store.list(root, { limit: 1_000 }).nodes).toHaveLength(300);
  });

  it('uses immutable root-bound expiring snapshots and truthful coverage', async () => {
    let clock = 0; const store = await registry({ now: () => clock, newId: (() => { let n = 0; return () => `s${++n}`; })(), snapshotTtlMs: 10 });
    for (let index = 0; index < 3; index++) await store.observe(observation({ providerTaskId: String(index), executionId: String(index) }));
    await store.setDiscoveryComplete(root, true);
    const first = store.list(root, { limit: 2 });
    await store.observe(observation({ providerTaskId: 'later', executionId: 'later' }));
    await store.setDiscoveryComplete(root, false);
    const second = store.list(root, { cursor: first.nextCursor! });
    expect(second.nodes).toHaveLength(1);
    expect(second.snapshotRevision).toBe(first.snapshotRevision);
    expect(second.discoveryComplete).toBe(true);
    expect(() => store.list('other', { cursor: first.nextCursor! })).toThrow(TaskRegistryError);
    clock = 11;
    expect(() => store.list(root, { cursor: first.nextCursor! })).toThrow(TaskRegistryError);
    expect(store.list(root).discoveryComplete).toBe(false);
    await store.setDiscoveryComplete(root, true);
    expect(store.list(root).discoveryComplete).toBe(true);
  });

  it('serializes writes, never rolls revisions back, and publishes only after persistence', async () => {
    const events: string[] = []; let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; }); let writes = 0;
    const store = await registry({ persist: async (path, contents) => { writes++; if (writes === 1) await gate; await writeFile(path, contents); } });
    store.subscribe((event) => events.push(`${event.type}:${event.revision}`));
    store.subscribe(() => { throw new Error('consumer failed'); });
    const one = store.observe(observation({ providerTaskId: '1', executionId: '1' }));
    const two = store.observe(observation({ providerTaskId: '2', executionId: '2' }));
    await Promise.resolve(); expect(events).toEqual([]); expect(store.list(root).nodes).toEqual([]); release();
    const [a, b] = await Promise.all([one, two]);
    expect(Number(b.revision)).toBeGreaterThan(Number(a.revision)); expect(events).toEqual(['updated:1', 'updated:2']);
    const failing = await registry({ persist: async () => { throw new Error('disk full'); } });
    await expect(failing.observe(observation())).rejects.toThrow('disk full');
    expect(failing.list(root).nodes).toEqual([]);
  });

  it('rejects corrupt or newer stores without overwriting them', async () => {
    const store = await registry();
    await writeFile(store.path, '{ bad');
    await expect(store.load()).rejects.toMatchObject({ code: 'TaskRegistryCorrupt' });
    expect(await readFile(store.path, 'utf8')).toBe('{ bad');
    await writeFile(store.path, JSON.stringify({ version: 99, nextTaskId: 1, nextRevision: 0, discoveryComplete: {}, nodes: [] }));
    await expect(store.load()).rejects.toMatchObject({ code: 'TaskRegistrySchemaTooNew' });
  });
});
